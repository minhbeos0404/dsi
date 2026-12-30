import type { LinkSnapshot, StreamSettings } from "../types";
import { INITIAL_LINK_SNAPSHOT } from "../types";
import { rgbaToRgb565 } from "./rgb565";

const MAX_BUFFERED_BYTES = 512 * 1024;
const PING_INTERVAL_MS = 2000;
const METRICS_INTERVAL_MS = 500;

export function websocketUrl(settings: Pick<StreamSettings, "host" | "port">): string {
  const raw = settings.host.trim();
  if (!raw) throw new Error("Enter the ESP32's IP address first.");

  let protocol: "ws:" | "wss:" = "ws:";
  let hostname = raw;
  let port = settings.port || 81;
  let path = "/";

  if (/^https?:\/\//i.test(raw) || /^wss?:\/\//i.test(raw)) {
    const parsed = new URL(raw);
    const secure = parsed.protocol === "wss:" || parsed.protocol === "https:";
    protocol = secure ? "wss:" : "ws:";
    hostname = parsed.hostname;
    port = Number(parsed.port) || (secure ? 443 : settings.port || 81);
    path = parsed.pathname || "/";
  } else {
    hostname = raw.replace(/^\[|\]$/g, "");
  }

  if (globalThis.location?.protocol === "https:" && protocol === "ws:") {
    throw new Error("An HTTPS page cannot open ws:// to a LAN ESP32. Use an HTTP preview or a wss:// gateway.");
  }
  const host = hostname.includes(":") && !hostname.startsWith("[") ? `[${hostname}]` : hostname;
  const defaultPort = (protocol === "wss:" && port === 443) || (protocol === "ws:" && port === 80);
  return `${protocol}//${host}${defaultPort ? "" : `:${port}`}${path}`;
}

function initialSnapshot(): LinkSnapshot {
  return { ...INITIAL_LINK_SNAPSHOT };
}

/** Browser side of the small, LAN-only RGB565/WebSocket protocol. */
export class Esp32Link {
  private socket: WebSocket | null = null;
  private settings: StreamSettings;
  private snapshot: LinkSnapshot = initialSnapshot();
  private onUpdate: (snapshot: LinkSnapshot) => void;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private metricsTimer: ReturnType<typeof setInterval> | null = null;
  private lastFrameAt = 0;
  private metricWindowStarted = 0;
  private metricWindowFrames = 0;
  private metricWindowBytes = 0;
  private totalFramesSent = 0;
  private intentionallyClosed = false;
  private connectGeneration = 0;

  constructor(settings: StreamSettings, onUpdate: (snapshot: LinkSnapshot) => void) {
    this.settings = { ...settings };
    this.onUpdate = onUpdate;
  }

  getSnapshot(): LinkSnapshot {
    return { ...this.snapshot };
  }

  private update(patch: Partial<LinkSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.onUpdate({ ...this.snapshot });
  }

  async connect(settings: StreamSettings): Promise<void> {
    this.settings = { ...settings };
    this.totalFramesSent = 0;
    this.disconnect(false);
    this.intentionallyClosed = false;
    const generation = ++this.connectGeneration;
    let url: string;
    try {
      url = websocketUrl(settings);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.update({ status: "error", error: message });
      throw error;
    }
    this.update({ ...initialSnapshot(), status: "connecting", device: settings.host || "ESP32" });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let socket: WebSocket;
      let timeout: ReturnType<typeof setTimeout> | null = null;
      const clearConnectionTimeout = () => {
        if (timeout) clearTimeout(timeout);
        timeout = null;
      };
      try {
        socket = new WebSocket(url);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.update({ status: "error", error: message });
        reject(error);
        return;
      }
      this.socket = socket;
      socket.binaryType = "arraybuffer";

      const fail = (message: string) => {
        if (generation !== this.connectGeneration) return;
        clearConnectionTimeout();
        this.intentionallyClosed = true;
        if (!settled) {
          settled = true;
          reject(new Error(message));
        }
        this.update({ status: "error", error: message });
        socket.close();
      };

      socket.onopen = () => {
        if (generation !== this.connectGeneration) {
          socket.close();
          return;
        }
        clearConnectionTimeout();
        settled = true;
        this.sendJson({
          type: "hello",
          protocol: 1,
          token: settings.token,
          screen: settings.screen,
          fps: settings.fps,
        });
        this.update({ status: "connected", error: "" });
        this.startTimers();
        resolve();
      };
      socket.onerror = () => fail("Could not reach the ESP32. Check its IP, port and Wi-Fi connection.");
      socket.onclose = () => {
        if (generation !== this.connectGeneration) return;
        clearConnectionTimeout();
        this.stopTimers();
        if (!settled) {
          settled = true;
          reject(new Error("The ESP32 closed the connection before it was ready."));
        }
        if (!this.intentionallyClosed && this.snapshot.status !== "error") {
          this.update({ status: "disconnected", error: "Connection closed. Reconnect to resume streaming." });
        }
      };
      socket.onmessage = (event) => this.handleMessage(event, generation);
      timeout = setTimeout(() => fail("Timed out connecting to the ESP32. Check its IP and Wi-Fi connection."), 10000);
    });
  }

  private handleMessage(event: MessageEvent, generation: number): void {
    if (generation !== this.connectGeneration || typeof event.data !== "string") return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(event.data) as Record<string, unknown>;
    } catch {
      return;
    }

    if (message.type === "ready") {
      this.update({
        device: typeof message.device === "string" ? message.device : "ESP32",
        status: "connected",
        error: "",
      });
    } else if (message.type === "status") {
      this.update({
        fps: typeof message.fps === "number" ? message.fps : this.snapshot.fps,
        rssi: typeof message.rssi === "number" ? message.rssi : this.snapshot.rssi,
      });
    } else if (message.type === "pong") {
      const sentAt = typeof message.sentAt === "number" ? message.sentAt : 0;
      const latency = sentAt ? Math.max(0, Math.round(performance.now() - sentAt)) : 0;
      this.update({ latency });
    } else if (message.type === "error") {
      this.update({ status: "error", error: typeof message.error === "string" ? message.error : "ESP32 error" });
    }
  }

  private sendJson(value: Record<string, unknown>): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(value));
  }

  private startTimers(): void {
    this.stopTimers();
    this.metricWindowStarted = performance.now();
    this.metricWindowFrames = 0;
    this.metricWindowBytes = 0;
    this.pingTimer = setInterval(() => {
      this.sendJson({ type: "ping", sentAt: performance.now() });
    }, PING_INTERVAL_MS);
    this.metricsTimer = setInterval(() => this.publishMetrics(), METRICS_INTERVAL_MS);
  }

  private stopTimers(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.metricsTimer) clearInterval(this.metricsTimer);
    this.pingTimer = null;
    this.metricsTimer = null;
  }

  private publishMetrics(): void {
    const now = performance.now();
    const elapsed = Math.max(1, now - this.metricWindowStarted);
    const fps = (this.metricWindowFrames * 1000) / elapsed;
    const bytesPerSecond = (this.metricWindowBytes * 1000) / elapsed;
    this.metricWindowStarted = now;
    this.metricWindowFrames = 0;
    this.metricWindowBytes = 0;
    this.update({ fps, bytesPerSecond, framesSent: this.totalFramesSent });
  }

  updateSettings(settings: StreamSettings): void {
    // Address/token changes are applied by the explicit Connect button. Screen
    // and frame-rate changes can be applied to an existing socket immediately.
    this.settings = { ...settings };
    this.sendJson({ type: "config", screen: settings.screen, fps: settings.fps });
  }

  /** Called by the render loop. Frames are dropped rather than allowed to build latency. */
  sendFrame(frame: Uint8Array): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN || this.snapshot.status !== "connected") return;
    const now = performance.now();
    const interval = 1000 / Math.max(1, this.settings.fps);
    if (now - this.lastFrameAt < interval) return;
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      this.update({ framesDropped: this.snapshot.framesDropped + 1 });
      return;
    }

    try {
      const encoded = rgbaToRgb565(frame, this.settings.screen);
      socket.send(encoded);
      this.lastFrameAt = now;
      this.metricWindowFrames++;
      this.metricWindowBytes += encoded.byteLength;
      this.totalFramesSent++;
    } catch (error) {
      this.update({ error: error instanceof Error ? error.message : String(error) });
    }
  }

  disconnect(notify = true): void {
    this.intentionallyClosed = true;
    this.connectGeneration++;
    this.stopTimers();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      if (notify && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "stop" }));
      }
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      socket.close();
    }
    if (notify) this.update({ ...initialSnapshot(), status: "disconnected" });
  }

  destroy(): void {
    this.disconnect(false);
  }
}
