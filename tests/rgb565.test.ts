import { describe, expect, it } from "vitest";
import { rgbaToRgb565, RGB565_FRAME_BYTES, SCREEN_PIXELS } from "../src/stream/rgb565";

function frame(): Uint8Array {
  const bytes = new Uint8Array(SCREEN_PIXELS * 4 * 2);
  const colors = [
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 255, 255],
  ];
  colors.forEach((color, index) => bytes.set(color, index * 4));
  bytes.set([0, 255, 0, 255], SCREEN_PIXELS * 4);
  return bytes;
}

describe("rgbaToRgb565", () => {
  it("converts RGBA colors to little-endian RGB565", () => {
    const result = rgbaToRgb565(frame(), "top");
    const view = new DataView(result.buffer);
    expect(result).toHaveLength(RGB565_FRAME_BYTES);
    expect(view.getUint16(0, true)).toBe(0xf800);
    expect(view.getUint16(2, true)).toBe(0x07e0);
    expect(view.getUint16(4, true)).toBe(0x001f);
    expect(view.getUint16(6, true)).toBe(0xffff);
  });

  it("selects the bottom screen independently", () => {
    const result = rgbaToRgb565(frame(), "bottom");
    const view = new DataView(result.buffer);
    expect(view.getUint16(0, true)).toBe(0x07e0);
  });

  it("rejects partial frames", () => {
    expect(() => rgbaToRgb565(new Uint8Array(12), "top")).toThrow("Incomplete emulator frame");
  });
});
