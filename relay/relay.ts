import { createHash } from "node:crypto";
import { WebSocket } from "ws";
import type { RawData } from "ws";

export const RELAY_PATH = "/relay";
export const MAX_RELAY_BUFFERED_BYTES = 512 * 1024;
export type RelayRole = "browser" | "esp32";

interface ClientState {
  socket: WebSocket;
  role?: RelayRole;
  sessionKey?: string;
  hello?: Record<string, unknown>;
}

interface RelaySession {
  browser?: WebSocket;
  esp32?: WebSocket;
  paired: boolean;
  updatedAt: number;
}

function sendJson(socket: WebSocket, value: Record<string, unknown>): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
}

function sendError(socket: WebSocket, message: string): void {
  sendJson(socket, { type: "error", error: message });
}

function tokenKey(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * A small rendezvous relay. The token is hashed in memory and is never logged.
 * Browser and ESP32 messages are forwarded unchanged after they pair.
 */
export class DsiRelay {
  private sessions = new Map<string, RelaySession>();
  private clients = new Map<WebSocket, ClientState>();

  handleConnection(socket: WebSocket): void {
    const state: ClientState = { socket };
    this.clients.set(socket, state);
    socket.on("message", (data: RawData, isBinary: boolean) => this.onMessage(state, data, isBinary));
    socket.on("close", () => this.onClose(state));
    socket.on("error", () => socket.close());
  }

  private onMessage(state: ClientState, data: RawData, isBinary: boolean): void {
    if (!state.role || !state.sessionKey) {
      if (!isBinary) this.handleHello(state, data.toString());
      return;
    }

    const session = this.sessions.get(state.sessionKey);
    if (!session?.paired) return;
    const peer = state.role === "browser" ? session.esp32 : session.browser;
    if (!peer || peer.readyState !== WebSocket.OPEN) return;
    if (isBinary && peer.bufferedAmount > MAX_RELAY_BUFFERED_BYTES) return;
    session.updatedAt = Date.now();
    if (isBinary) peer.send(data, { binary: true });
    else peer.send(data.toString());
  }

  private handleHello(state: ClientState, text: string): void {
    let hello: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid hello");
      hello = parsed as Record<string, unknown>;
    } catch {
      sendError(state.socket, "invalid JSON");
      state.socket.close(1008, "invalid JSON");
      return;
    }

    const role = hello.role;
    const token = typeof hello.token === "string" ? hello.token : "";
    if (hello.type !== "hello" || hello.relay !== true || (role !== "browser" && role !== "esp32")) {
      sendError(state.socket, "invalid relay hello");
      state.socket.close(1008, "invalid relay hello");
      return;
    }
    if (token.length < 8 || token.length > 256) {
      sendError(state.socket, "pairing token must be 8–256 characters");
      state.socket.close(1008, "invalid token");
      return;
    }

    const key = tokenKey(token);
    let session = this.sessions.get(key);
    if (!session) {
      session = { paired: false, updatedAt: Date.now() };
      this.sessions.set(key, session);
    }
    const existing = session[role];
    if (existing && existing !== state.socket && existing.readyState === WebSocket.OPEN) {
      sendError(state.socket, `a ${role} is already paired with this token`);
      state.socket.close(1008, "role already connected");
      return;
    }

    state.role = role;
    state.sessionKey = key;
    state.hello = hello;
    session[role] = state.socket;
    session.updatedAt = Date.now();
    this.prune();

    if (session.browser && session.esp32) this.pair(session);
    else sendJson(state.socket, { type: "relayStatus", status: "waiting", role });
  }

  private pair(session: RelaySession): void {
    if (!session.browser || !session.esp32) return;
    session.paired = true;
    session.updatedAt = Date.now();
    const browserState = this.clients.get(session.browser);
    const screen = typeof browserState?.hello?.screen === "string" ? browserState.hello.screen : "top";
    const fps = typeof browserState?.hello?.fps === "number" ? browserState.hello.fps : 15;
    // Queue the device handshake before releasing the browser to send frames.
    sendJson(session.esp32, { type: "relayReady", device: "DSi Link relay" });
    sendJson(session.esp32, { type: "config", screen, fps });
    sendJson(session.browser, {
      type: "ready",
      device: "ESP32-S3 via Codespace relay",
      relay: true,
    });
  }

  private onClose(state: ClientState): void {
    this.clients.delete(state.socket);
    if (!state.sessionKey) return;
    const session = this.sessions.get(state.sessionKey);
    if (!session) return;

    if (session.browser === state.socket) session.browser = undefined;
    if (session.esp32 === state.socket) session.esp32 = undefined;
    session.paired = false;
    session.updatedAt = Date.now();

    const peer = session.browser ?? session.esp32;
    if (peer && peer.readyState === WebSocket.OPEN) {
      sendJson(peer, { type: "relayStatus", status: "disconnected" });
    }
    if (!session.browser && !session.esp32) this.sessions.delete(state.sessionKey);
  }

  private prune(): void {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [key, session] of this.sessions) {
      if (!session.browser && !session.esp32) this.sessions.delete(key);
      else if (session.updatedAt < cutoff) {
        session.browser?.close(1000, "relay session expired");
        session.esp32?.close(1000, "relay session expired");
        this.sessions.delete(key);
      }
    }
  }

  close(): void {
    for (const { socket } of this.clients.values()) socket.close(1001, "relay shutdown");
    this.clients.clear();
    this.sessions.clear();
  }
}
