import { describe, expect, it } from "vitest";
import { websocketUrl } from "../src/stream/esp32";

describe("ESP32 WebSocket address", () => {
  it("uses the reference port for an IP address", () => {
    expect(websocketUrl({ host: "192.168.1.50", port: 81 })).toBe("ws://192.168.1.50:81/");
  });

  it("accepts an explicit secure gateway URL", () => {
    expect(websocketUrl({ host: "wss://example.com/dsi", port: 81 })).toBe("wss://example.com/dsi");
  });

  it("requires an address", () => {
    expect(() => websocketUrl({ host: " ", port: 81 })).toThrow("Enter the ESP32");
  });
});
