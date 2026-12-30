import { afterEach, describe, expect, it, vi } from "vitest";
import { relayWebsocketUrl, websocketUrl } from "../src/stream/esp32";

afterEach(() => vi.unstubAllGlobals());

describe("ESP32 WebSocket address", () => {
  it("uses the reference port for an IP address", () => {
    expect(websocketUrl({ host: "192.168.1.50", port: 81 })).toBe("ws://192.168.1.50:81/");
  });

  it("accepts an explicit secure gateway URL", () => {
    expect(websocketUrl({ host: "wss://example.com/dsi", port: 81 })).toBe("wss://example.com/dsi");
  });

  it("requires an address in direct mode", () => {
    expect(() => websocketUrl({ host: " ", port: 81 })).toThrow("Enter the ESP32");
  });

  it("uses the current Codespace origin for the relay", () => {
    vi.stubGlobal("location", { protocol: "https:", host: "sample-5173-abc.app.github.dev" });
    expect(websocketUrl({ host: "", port: 81, transport: "relay" })).toBe(
      "wss://sample-5173-abc.app.github.dev/relay",
    );
  });

  it("accepts an explicit relay URL and adds the default path", () => {
    expect(relayWebsocketUrl("https://sample-5173-abc.app.github.dev")).toBe(
      "wss://sample-5173-abc.app.github.dev/relay",
    );
    expect(relayWebsocketUrl("wss://relay.example.com/custom")).toBe("wss://relay.example.com/custom");
  });

  it("does not downgrade an HTTPS page to an insecure relay", () => {
    vi.stubGlobal("location", { protocol: "https:", host: "sample.app.github.dev" });
    expect(() => relayWebsocketUrl("ws://relay.example.com/relay")).toThrow("cannot open ws://");
  });
});
