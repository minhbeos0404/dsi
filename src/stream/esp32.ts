import type { LinkSnapshot, StreamSettings } from "../types";
import { INITIAL_LINK_SNAPSHOT } from "../types";
import { rgbaToRgb565 } from "./rgb565";

const MAX_BUFFERED_BYTES = 512 * 1024;
const PING_INTERVAL_MS = 2000;
const METRICS_INTERVAL_MS = 500;
const DIRECT_CONNECTION_TIMEOUT_MS = 10_000;
const RELAY_CONNECTION_TIMEOUT_MS = 30_000;

type UrlSettings = Pick<StreamSettings, "host" | "port"> & Partial<Pick<StreamSettings, "transport">>;

function formatHostname(hostname: string): string {
  const bare = hostname.replace(/^\[|\]$/g, "");
  return bare.includes(":") ? `[${bare}]` : bare;
}

/** Resolve the same-origin Codespace relay, or an explicitly supplied relay URL. */
export function relayWebsocketUrl(raw: string): string {
  const pageIsSecure = globalThis.location?.protocol === "https:";
  let protocol: "ws:" | "wss:" = pageIsSecure ? "wss:" : "ws:";
  let host = globalThis.location?.host ?? "";
  let path = "/relay";
  const value = raw.trim();

  if (value) {
    const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(value);
    const parsed = new URL(hasScheme ? value : `${protocol === "wss:" ? "https" : "http"}://${value}`);
    if (!['ws:', 'wss:', 'http:', 'https:'].includes(parsed.protocol)) {
      throw new Error("Use a ws://, wss://, http:// or https:// relay URL.");
    }
    const secure = parsed.protocol === "wss:" || parsed.protocol === "https:";
    if (pageIsSecure && !secure) {
      throw new Error("An HTTPS page cannot open ws://. Use the same-origin wss:// relay.");
    }
    protocol = secure ? "wss:" : "ws:";
    host = parsed.host;
    path = parsed.pathname === "/" ? "/relay" : parsed.pathname;
  }

  if (!host) throw new Error("Open the Codespace preview or enter its relay URL.");
  if (pageIsSecure && protocol === "ws:") {
    throw new Error("An HTTPS page cannot open ws://. Use wss:// for the relay.");
  }
  return `${protocol}//${host}${path || "/relay"}`;
}

export function websocketUrl(settings: UrlSettings): string {
  if (settings.transport === "relay") return relayWebsocketUrl(settings.host);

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
    throw new Error("An HTTPS page cannot open ws:// to a LAN ESP32. Use Codespace relay mode or an HTTP preview.");
  }
  const host = formatHostname(hostname);
  const defaultPort = (protocol === "wss:" && port === 443) || (protocol === "ws:" && port === 80);
  return `${protocol}//${host}${defaultPort ? "" : `:${port}`}${path}`;
}

function initialSnapshot(): LinkSnapshot {
  return { ...INITIAL_LINK_SNAPSHOT };
}

/** Browser side of the RGB565/WebSocket protocol and the Codespace relay. */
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
  private connectionCancel: (() => void) | null = null;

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
    if (settings.transport === "relay" && settings.token.length < 8) {
      const error = new Error("Generate a pairing code of at least 8 characters for Codespace relay mode.");
      this.update({ status: "error", error: error.message });
      throw error;
    }

    const generation = ++this.connectGeneration;
    let url: string;
    try {
      url = websocketUrl(settings);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.update({ status: "error", error: message });
      throw error;
    }
    const relayMode = settings.transport === "relay";
    this.update({
      ...initialSnapshot(),
      status: "connecting",
      device: relayMode ? "Codespace relay" : settings.host || "ESP32",
    });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let socket: WebSocket;
      let timeout: ReturnType<typeof setTimeout> | null = null;

      function clearConnectionTimeout() {
        if (timeout) clearTimeout(timeout);
        timeout = null;
      }
      const cancel = () => {
        if (settled) return;
        settled = true;
        clearConnectionTimeout();
        if (this.connectionCancel === cancel) this.connectionCancel = null;
        reject(new Error("Connection cancelled."));
      };
      this.connectionCancel = cancel;

      const fail = (message: string) => {
        if (generation !== this.connectGeneration) return;
        clearConnectionTimeout();
        this.intentionallyClosed = true;
        this.connectionCancel = null;
        if (!settled) {
          settled = true;
          reject(new Error(message));
        }
        this.update({ status: "error", error: message });
        if (socket) socket.close();
      };

      try {
        socket = new WebSocket(url);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.connectionCancel = null;
        this.update({ status: "error", error: message });
        reject(error);
        return;
      }
      this.socket = socket;
      socket.binaryType = "arraybuffer";

      socket.onopen = () => {
        if (generation !== this.connectGeneration) {
          socket.close();
          return;
        }
        this.sendJson({
          type: "hello",
          protocol: 1,
          ...(relayMode ? { relay: true, role: "browser" as const } : {}),
          token: settings.token,
          screen: settings.screen,
          fps: settings.fps,
        });
      };
      socket.onerror = () => {
        if (this.snapshot.status !== "error") {
          fail(relayMode
            ? "Could not reach the Codespace relay. Check the preview and port forwarding."
            : "Could not reach the ESP32. Check its IP, port and Wi-Fi connection.");
        }
      };
      socket.onclose = () => {
        if (generation !== this.connectGeneration) return;
        clearConnectionTimeout();
        this.stopTimers();
        this.connectionCancel = null;
        if (!settled) {
          settled = true;
          reject(new Error(relayMode
            ? "The relay closed before the ESP32 paired. Check the pairing code and try again."
            : "The ESP32 closed the connection before it was ready."));
        }
        if (!this.intentionallyClosed && this.snapshot.status !== "error") {
          this.update({ status: "disconnected", error: "Connection closed. Reconnect to resume streaming." });
        }
      };
      socket.onmessage = (event) => this.handleMessage(event, generation, () => {
        if (settled) return;
        settled = true;
        clearConnectionTimeout();
        this.connectionCancel = null;
        this.update({ status: "connected", error: "" });
        this.startTimers();
        resolve();
      }, fail);
      timeout = setTimeout(() => fail(relayMode
        ? "Timed out waiting for the ESP32 to pair. Check the relay URL and pairing code."
        : "Timed out connecting to the ESP32. Check its IP and Wi-Fi connection."), relayMode ? RELAY_CONNECTION_TIMEOUT_MS : DIRECT_CONNECTION_TIMEOUT_MS);
    });
  }

  private handleMessage(
    event: MessageEvent,
    generation: number,
    onReady: () => void,
    onError: (message: string) => void,
  ): void {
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
      onReady();
    } else if (message.type === "relayStatus") {
      if (message.status === "disconnected") {
        this.update({ status: "disconnected", error: "The ESP32 disconnected from the relay." });
      }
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
      const error = typeof message.error === "string" ? message.error : "ESP32 error";
      onError(error);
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
    this.connectionCancel?.();
    this.connectionCancel = null;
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
