import type {
  CoreSettings,
  EmulatorSnapshot,
  SystemFileKey,
  SystemFileSizes,
} from "../types";
import { EMPTY_SYSTEM_FILES, INITIAL_EMULATOR_SNAPSHOT } from "../types";
import { RGBA_FRAME_BYTES, SCREEN_HEIGHT, SCREEN_WIDTH } from "../stream/rgb565";

const FRAME_RATE = 59.8261;
const KEY_MAP: Record<string, number> = {
  KeyX: 0, // A
  KeyZ: 1, // B
  Backspace: 2, // Select
  Enter: 3, // Start
  ArrowRight: 4,
  ArrowLeft: 5,
  ArrowUp: 6,
  ArrowDown: 7,
  KeyW: 8, // R
  KeyQ: 9, // L
  KeyS: 10, // X
  KeyA: 11, // Y
};

const SYSTEM_PATHS: Record<SystemFileKey, string> = {
  bios9: "/pilas/system/bios9.bin",
  bios7: "/pilas/system/bios7.bin",
  firmware: "/pilas/system/firmware.bin",
  dsiBios9: "/pilas/system/dsi-bios9i.bin",
  dsiBios7: "/pilas/system/dsi-bios7i.bin",
  dsiFirmware: "/pilas/system/dsi-firmware.bin",
  dsiNand: "/pilas/system/dsi-nand.bin",
  dsiSd: "/pilas/system/dsi-sd.img",
  dldiSd: "/pilas/system/dldi-sd.img",
};

const SYSTEM_SIZES: Partial<Record<SystemFileKey, number>> = {
  bios9: 0x1000,
  bios7: 0x4000,
  dsiBios9: 0x10000,
  dsiBios7: 0x10000,
};

interface EngineHandlers {
  onSnapshot: (patch: Partial<EmulatorSnapshot>) => void;
  onFrame: (frame: Uint8Array) => void;
  onAudioChange?: (enabled: boolean) => void;
}

interface PendingCall {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

type InputSource = "keyboard" | "touch" | "gamepad";

/** Owns the module worker, frame presentation, audio and active-low DS inputs. */
export class EmulatorEngine {
  private worker: Worker | null = null;
  private initPromise: Promise<void> | null = null;
  private handlers: EngineHandlers;
  private settings: CoreSettings;
  private snapshot: EmulatorSnapshot = {
    ...INITIAL_EMULATOR_SNAPSHOT,
    systemFiles: { ...EMPTY_SYSTEM_FILES },
  };
  private canvas: HTMLCanvasElement | null = null;
  private context: CanvasRenderingContext2D | null = null;
  private imageData: ImageData | null = null;
  private frameQueue: ArrayBuffer[] = [];
  private animationFrame = 0;
  private destroyed = false;
  private readyResolve: (() => void) | null = null;
  private readyReject: ((error: Error) => void) | null = null;
  private callId = 0;
  private calls = new Map<number, PendingCall>();
  private masks: Record<InputSource, number> = { keyboard: 0xfff, touch: 0xfff, gamepad: 0xfff };
  private lastSentMask = -1;
  private lastFrameTime = 0;
  private fpsFrames = 0;
  private fpsStarted = 0;
  private audioContext: AudioContext | null = null;
  private audioNode: AudioWorkletNode | null = null;
  private audioEnabled = false;
  private gamepadConnected = false;

  constructor(handlers: EngineHandlers, settings: CoreSettings) {
    this.handlers = {
      ...handlers,
      onSnapshot: (patch) => {
        this.snapshot = { ...this.snapshot, ...patch };
        handlers.onSnapshot(patch);
      },
    };
    this.settings = settings;
  }

  init(): Promise<void> {
    if (!this.initPromise) this.initPromise = this.initialize();
    return this.initPromise;
  }

  private async initialize(): Promise<void> {
    if (this.worker) return;
    this.worker = new Worker(new URL("./core-worker.js", import.meta.url), {
      type: "module",
      name: "dsi-link-melonds",
    });
    this.worker.onmessage = (event) => this.handleWorkerMessage(event.data);
    this.worker.onerror = (event) => {
      const error = new Error(event.message || "The emulator worker stopped unexpectedly.");
      this.handlers.onSnapshot({ coreStatus: "error", error: error.message, loading: false });
      this.readyReject?.(error);
      for (const call of this.calls.values()) {
        clearTimeout(call.timeout);
        call.reject(error);
      }
      this.calls.clear();
    };

    const ready = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    this.worker.postMessage({ type: "init", settings: this.settings });
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("The emulator core took too long to start.")), 45000);
    });
    try {
      await Promise.race([ready, timeout]);
      this.handlers.onSnapshot({ coreStatus: "ready", error: "" });
      this.startRenderLoop();
      window.addEventListener("keydown", this.onKeyDown);
      window.addEventListener("keyup", this.onKeyUp);
      window.addEventListener("blur", this.onWindowBlur);
      document.addEventListener("visibilitychange", this.onVisibilityChange);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.handlers.onSnapshot({ coreStatus: "error", error: message, loading: false });
      throw error;
    }
  }

  attachCanvas(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas;
    if (!canvas) {
      this.context = null;
      this.imageData = null;
      return;
    }
    canvas.width = SCREEN_WIDTH;
    canvas.height = SCREEN_HEIGHT * 2;
    this.context = canvas.getContext("2d", { alpha: false });
    this.imageData = this.context?.createImageData(SCREEN_WIDTH, SCREEN_HEIGHT * 2) ?? null;
    if (this.context) {
      this.context.fillStyle = "#05080b";
      this.context.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  private startRenderLoop(): void {
    if (this.animationFrame) return;
    const tick = (now: number) => {
      if (this.destroyed) return;
      this.pollGamepad();
      this.presentFrame();
      this.animationFrame = requestAnimationFrame(tick);
    };
    this.animationFrame = requestAnimationFrame(tick);
  }

  private presentFrame(): void {
    if (!this.worker || document.hidden) return;
    if (this.frameQueue.length > 3) {
      const dropped = this.frameQueue.length - 1;
      this.frameQueue.splice(0, dropped);
      this.worker.postMessage({ type: "frameShown", count: dropped });
    }
    const buffer = this.frameQueue.shift();
    if (!buffer) return;
    const frame = new Uint8Array(buffer);
    this.drawFrame(frame);
    this.handlers.onFrame(frame);
    this.worker.postMessage({ type: "frameShown", count: 1 });
    this.fpsFrames++;
    if (!this.fpsStarted) this.fpsStarted = performance.now();
    const elapsed = performance.now() - this.fpsStarted;
    if (elapsed >= 1000) {
      const fps = (this.fpsFrames * 1000) / elapsed;
      this.handlers.onSnapshot({ fps, speed: Math.round((fps / FRAME_RATE) * 100) });
      this.fpsFrames = 0;
      this.fpsStarted = performance.now();
    }
  }

  private drawFrame(frame: Uint8Array): void {
    if (!this.context || !this.imageData || frame.byteLength < RGBA_FRAME_BYTES) return;
    this.imageData.data.set(frame.subarray(0, RGBA_FRAME_BYTES));
    this.context.putImageData(this.imageData, 0, 0);
  }

  private handleWorkerMessage(message: any): void {
    if (this.destroyed) return;
    switch (message.type) {
      case "ready":
        this.readyResolve?.();
        this.readyResolve = null;
        this.readyReject = null;
        break;
      case "result": {
        const call = this.calls.get(message.id);
        if (call) {
          clearTimeout(call.timeout);
          this.calls.delete(message.id);
          call.resolve(message);
        }
        break;
      }
      case "frame":
        if (message.buffer) this.frameQueue.push(message.buffer as ArrayBuffer);
        break;
      case "systemFiles":
        this.handlers.onSnapshot({ systemFiles: { ...message.files } as SystemFileSizes });
        break;
      case "storageSizes":
        this.handlers.onSnapshot({
          storage: { nand: message.nand || 0, sd: message.sd || 0, dldi: message.dldi || 0 },
        });
        break;
      case "saveState":
        this.handlers.onSnapshot({ saveStatus: message.value === "ok" ? "Saved" : message.value });
        break;
      case "event":
        if (message.eventType === "core-error") {
          this.handlers.onSnapshot({ error: String(message.detail || "Emulator core error") });
        }
        break;
      case "console":
        if (message.level === "warn") console.warn(message.text);
        break;
      default:
        break;
    }
  }

  private request(message: Record<string, unknown>, transfer: Transferable[] = []): Promise<any> {
    if (!this.worker) return Promise.reject(new Error("The emulator core is not ready."));
    const id = ++this.callId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.calls.delete(id);
        reject(new Error("The emulator core did not respond."));
      }, 30000);
      this.calls.set(id, { resolve, reject, timeout });
      try {
        this.worker?.postMessage({ ...message, id }, transfer);
      } catch (error) {
        clearTimeout(timeout);
        this.calls.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async loadRom(bytes: Uint8Array, name: string): Promise<void> {
    await this.init();
    if (!this.worker) throw new Error("Wait for the emulator core to finish loading.");
    this.handlers.onSnapshot({ loading: true, error: "", romName: name });
    this.worker.postMessage({ type: "settings", settings: this.settings });
    try {
      const result = await this.request({ type: "loadRom", name, bytes }, [bytes.buffer]);
      if (!result.ok) throw new Error(result.error || "The core could not load this ROM.");
      this.frameQueue = [];
      this.handlers.onSnapshot({
        loading: false,
        romLoaded: true,
        romName: name,
        paused: false,
        saveStatus: result.saveStatus === "ok" ? "Saved" : "New save",
        error: "",
      });
      void this.startAudio();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.handlers.onSnapshot({ loading: false, error: message });
      throw error;
    }
  }

  setSettings(settings: CoreSettings): void {
    this.settings = settings;
    this.worker?.postMessage({ type: "settings", settings });
  }

  pause(): void {
    this.worker?.postMessage({ type: "pause", paused: true });
    this.handlers.onSnapshot({ paused: true });
  }

  resume(): void {
    this.worker?.postMessage({ type: "pause", paused: false });
    this.handlers.onSnapshot({ paused: false, error: "" });
    void this.startAudio();
  }

  async reset(): Promise<void> {
    const result = await this.request({ type: "reset" });
    if (!result.ok) throw new Error(result.error || "Reset failed.");
    this.frameQueue = [];
    this.handlers.onSnapshot({ paused: false, error: "" });
  }

  async createSaveState(): Promise<Uint8Array> {
    const result = await this.request({ type: "stateCreate" });
    if (!result.ok) throw new Error(result.error || "Could not create a save state.");
    return new Uint8Array(result.bytes);
  }

  async loadSaveState(bytes: Uint8Array): Promise<void> {
    const result = await this.request({ type: "stateLoad", bytes }, [bytes.buffer]);
    if (!result.ok) throw new Error(result.error || "Could not load this save state.");
    this.frameQueue = [];
  }

  async exportSave(): Promise<Uint8Array> {
    const result = await this.request({ type: "exportSave" });
    if (!result.ok) throw new Error(result.error || "No save is available.");
    return new Uint8Array(result.bytes);
  }

  async saveSystemFile(key: SystemFileKey, bytes: Uint8Array): Promise<void> {
    const size = bytes.byteLength;
    const expected = SYSTEM_SIZES[key];
    if (expected && size !== expected) {
      throw new Error(`This file must be exactly ${expected.toLocaleString()} bytes.`);
    }
    if (!size) throw new Error("Choose a non-empty system file.");
    const result = await this.request(
      { type: "saveSystem", key, path: SYSTEM_PATHS[key], bytes },
      [bytes.buffer],
    );
    if (!result.ok) throw new Error(result.error || "Could not save this system file.");
    this.handlers.onSnapshot({
      systemFiles: { ...this.snapshot.systemFiles, [key]: size },
    });
  }

  async exportImage(kind: "nand" | "sd" | "dldi"): Promise<Uint8Array> {
    const result = await this.request({ type: "downloadImage", kind });
    if (!result.ok) throw new Error(result.error || "That disk image is not stored yet.");
    return new Uint8Array(result.bytes);
  }

  setButton(bit: number, pressed: boolean, source: InputSource = "touch"): void {
    if (bit < 0 || bit > 11) return;
    let mask = this.masks[source];
    mask = pressed ? mask & ~(1 << bit) : mask | (1 << bit);
    this.masks[source] = mask;
    this.sendMask();
  }

  setGamepadMask(mask: number): void {
    this.masks.gamepad = mask;
    this.sendMask();
  }

  private sendMask(): void {
    const mask = this.masks.keyboard & this.masks.touch & this.masks.gamepad;
    if (mask === this.lastSentMask) return;
    this.lastSentMask = mask;
    this.worker?.postMessage({ type: "key", mask });
  }

  touch(x: number, y: number, down: boolean): void {
    this.worker?.postMessage({ type: "touch", x, y, down: down ? 1 : 0 });
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.isTypingTarget(event.target)) return;
    const bit = KEY_MAP[event.code];
    if (bit === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    this.setButton(bit, true, "keyboard");
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (this.isTypingTarget(event.target)) return;
    const bit = KEY_MAP[event.code];
    if (bit === undefined) return;
    event.preventDefault();
    this.setButton(bit, false, "keyboard");
  };

  private isTypingTarget(target: EventTarget | null): boolean {
    return target instanceof HTMLElement && (
      target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable
    );
  }

  private onWindowBlur = (): void => {
    this.masks.keyboard = 0xfff;
    this.masks.touch = 0xfff;
    this.sendMask();
  };

  private onVisibilityChange = (): void => {
    this.worker?.postMessage({ type: "active", active: !document.hidden });
    if (document.hidden) this.onWindowBlur();
  };

  private pollGamepad(): void {
    if (!navigator.getGamepads) return;
    const pad = Array.from(navigator.getGamepads()).find(Boolean);
    if (!pad) {
      if (this.gamepadConnected) {
        this.gamepadConnected = false;
        this.setGamepadMask(0xfff);
      }
      return;
    }
    this.gamepadConnected = true;
    let mask = 0xfff;
    const press = (bit: number) => { mask &= ~(1 << bit); };
    if (pad.buttons[1]?.pressed) press(0);
    if (pad.buttons[0]?.pressed) press(1);
    if (pad.buttons[8]?.pressed) press(2);
    if (pad.buttons[9]?.pressed) press(3);
    if (pad.buttons[15]?.pressed || (pad.axes[0] ?? 0) > 0.5) press(4);
    if (pad.buttons[14]?.pressed || (pad.axes[0] ?? 0) < -0.5) press(5);
    if (pad.buttons[12]?.pressed || (pad.axes[1] ?? 0) < -0.5) press(6);
    if (pad.buttons[13]?.pressed || (pad.axes[1] ?? 0) > 0.5) press(7);
    if (pad.buttons[5]?.pressed) press(8);
    if (pad.buttons[4]?.pressed) press(9);
    if (pad.buttons[3]?.pressed) press(10);
    if (pad.buttons[2]?.pressed) press(11);
    this.setGamepadMask(mask);
  }

  async startAudio(): Promise<void> {
    if (this.audioEnabled || !this.worker) return;
    const AudioContextConstructor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextConstructor) return;
    try {
      if (!this.audioContext) {
        this.audioContext = new AudioContextConstructor({ sampleRate: 48000, latencyHint: "interactive" });
        await this.audioContext.audioWorklet.addModule("/core/audio-worklet.js");
        this.audioNode = new AudioWorkletNode(this.audioContext, "pilas-audio-worklet", {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        this.audioNode.connect(this.audioContext.destination);
        const channel = new MessageChannel();
        this.audioNode.port.postMessage({ type: "attach", port: channel.port2 }, [channel.port2]);
        this.worker.postMessage({ type: "audioPort", port: channel.port1 }, [channel.port1]);
      }
      await this.audioContext.resume();
      this.audioEnabled = true;
      this.handlers.onAudioChange?.(true);
    } catch (error) {
      console.warn("Audio could not start", error);
      this.handlers.onAudioChange?.(false);
    }
  }

  async stopAudio(): Promise<void> {
    this.audioEnabled = false;
    this.handlers.onAudioChange?.(false);
    if (this.audioContext) await this.audioContext.suspend();
  }

  async toggleAudio(): Promise<void> {
    if (this.audioEnabled) await this.stopAudio();
    else await this.startAudio();
  }

  getAudioEnabled(): boolean {
    return this.audioEnabled;
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.animationFrame);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onWindowBlur);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    for (const call of this.calls.values()) {
      clearTimeout(call.timeout);
      call.reject(new Error("The emulator was closed."));
    }
    this.calls.clear();
    this.worker?.terminate();
    this.worker = null;
    if (this.audioContext) void this.audioContext.close();
    this.audioContext = null;
    this.audioNode = null;
  }
}
