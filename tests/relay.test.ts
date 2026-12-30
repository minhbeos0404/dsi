import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { RawData } from "ws";
import { DsiRelay } from "../relay/relay";
import { Esp32Link } from "../src/stream/esp32";
import { RGBA_FRAME_BYTES, RGB565_FRAME_BYTES } from "../src/stream/rgb565";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.unstubAllGlobals();
});

async function relayHarness() {
  const server = createServer();
  const sockets = new WebSocketServer({ server, path: "/relay", maxPayload: 256 * 1024 });
  const relay = new DsiRelay();
  sockets.on("connection", (socket) => relay.handleConnection(socket));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const url = `ws://127.0.0.1:${address.port}/relay`;
  cleanups.push(async () => {
    relay.close();
    for (const client of sockets.clients) client.terminate();
    sockets.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return url;
}

function connect(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.once("open", () => resolve(socket));
    socket.once("error", reject);
  });
}

type ReceivedMessage = { data: Buffer; binary: boolean };
function asBuffer(data: RawData): Buffer {
  if (Array.isArray(data)) return Buffer.concat(data);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  return Buffer.from(data);
}
function collectMessages(socket: WebSocket) {
  const queue: ReceivedMessage[] = [];
  const waiters: Array<(message: ReceivedMessage) => void> = [];
  socket.on("message", (data: RawData, binary: boolean) => {
    const message = { data: asBuffer(data), binary };
    const waiter = waiters.shift();
    if (waiter) waiter(message);
    else queue.push(message);
  });
  return () => new Promise<ReceivedMessage>((resolve) => {
    const message = queue.shift();
    if (message) resolve(message);
    else waiters.push(resolve);
  });
}

function hello(role: string, token: string): string {
  return JSON.stringify({ type: "hello", relay: true, role, token, screen: "top", fps: 15 });
}

describe("DsiRelay", () => {
  it("pairs browser and ESP32 and forwards binary frames unchanged", async () => {
    const url = await relayHarness();
    const browser = await connect(url);
    const esp32 = await connect(url);
    cleanups.push(() => { browser.close(); esp32.close(); });
    const nextBrowserMessage = collectMessages(browser);
    const nextEsp32Message = collectMessages(esp32);

    browser.send(hello("browser", "test-token-123"));
    expect(JSON.parse((await nextBrowserMessage()).data.toString()).status).toBe("waiting");

    esp32.send(hello("esp32", "test-token-123"));
    expect(JSON.parse((await nextBrowserMessage()).data.toString()).type).toBe("ready");
    expect(JSON.parse((await nextEsp32Message()).data.toString()).type).toBe("relayReady");
    expect(JSON.parse((await nextEsp32Message()).data.toString()).type).toBe("config");

    const frame = Buffer.alloc(98304);
    for (let i = 0; i < frame.length; i++) frame[i] = i % 251;
    const received = nextEsp32Message();
    browser.send(frame);
    const result = await received;
    expect(result.binary).toBe(true);
    expect(result.data.equals(frame)).toBe(true);
  });

  it("keeps pairing tokens in separate sessions", async () => {
    const url = await relayHarness();
    const browserOne = await connect(url);
    const browserTwo = await connect(url);
    const esp32Two = await connect(url);
    cleanups.push(() => { browserOne.close(); browserTwo.close(); esp32Two.close(); });
    const nextBrowserOne = collectMessages(browserOne);
    const nextBrowserTwo = collectMessages(browserTwo);
    const nextEsp32Two = collectMessages(esp32Two);

    browserOne.send(hello("browser", "token-one"));
    esp32Two.send(hello("esp32", "token-two"));
    browserTwo.send(hello("browser", "token-two"));
    expect(JSON.parse((await nextBrowserOne()).data.toString()).status).toBe("waiting");
    expect(JSON.parse((await nextEsp32Two()).data.toString()).status).toBe("waiting");
    expect(JSON.parse((await nextBrowserTwo()).data.toString()).type).toBe("ready");
    expect(JSON.parse((await nextEsp32Two()).data.toString()).type).toBe("relayReady");
  });

  it("connects the browser client and forwards an RGB565 frame", async () => {
    const url = await relayHarness();
    const port = new URL(url).port;
    vi.stubGlobal("location", { protocol: "http:", host: `127.0.0.1:${port}` });
    const esp32 = await connect(url);
    const nextEsp32Message = collectMessages(esp32);
    const token = "browser-client-token";
    const link = new Esp32Link({
      host: "",
      port: 81,
      token,
      screen: "top",
      fps: 15,
      transport: "relay",
    }, () => undefined);
    cleanups.push(() => { link.destroy(); esp32.close(); });

    const connecting = link.connect({
      host: "",
      port: 81,
      token,
      screen: "top",
      fps: 15,
      transport: "relay",
    });
    esp32.send(hello("esp32", token));
    await connecting;

    const frame = new Uint8Array(RGBA_FRAME_BYTES);
    link.sendFrame(frame);
    let message = await nextEsp32Message();
    while (!message.binary) message = await nextEsp32Message();
    expect(message.binary).toBe(true);
    expect(message.data).toHaveLength(RGB565_FRAME_BYTES);
    link.destroy();
    esp32.close();
  });

  it.each(["not json", "null", "[]"])("rejects malformed relay handshake %s", async (payload) => {
    const url = await relayHarness();
    const socket = await connect(url);
    cleanups.push(() => socket.close());
    const nextMessage = collectMessages(socket);
    socket.send(payload);
    expect(JSON.parse((await nextMessage()).data.toString()).error).toBe("invalid JSON");
  });
});
