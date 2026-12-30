import { describe, expect, it } from "vitest";
import { isRomFile, parseRomHeader } from "../src/emulator/rom";

describe("ROM browser metadata", () => {
  it("accepts supported ROM extensions case-insensitively", () => {
    expect(isRomFile("game.NDS")).toBe(true);
    expect(isRomFile("game.dsi")).toBe(true);
    expect(isRomFile("notes.txt")).toBe(false);
  });

  it("reads the title, game code and DSi unit code from a header", () => {
    const bytes = new Uint8Array(0x1000);
    bytes.set(new TextEncoder().encode("TEST GAME"), 0x20);
    bytes.set(new TextEncoder().encode("ABCD"), 0x0c);
    bytes[0x12] = 3;
    const result = parseRomHeader(bytes, "dump.nds");
    expect(result.title).toBe("TEST GAME");
    expect(result.gameCode).toBe("ABCD");
    expect(result.mode).toBe("DSi");
  });

  it("uses the filename when a homebrew header has no title", () => {
    const result = parseRomHeader(new Uint8Array(0x1000), "homebrew.nds");
    expect(result.title).toBe("homebrew");
    expect(result.mode).toBe("DS");
  });
});
