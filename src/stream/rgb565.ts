import type { ScreenName } from "../types";

export const SCREEN_WIDTH = 256;
export const SCREEN_HEIGHT = 192;
export const SCREEN_PIXELS = SCREEN_WIDTH * SCREEN_HEIGHT;
export const RGBA_FRAME_BYTES = SCREEN_PIXELS * 4 * 2;
export const RGB565_FRAME_BYTES = SCREEN_PIXELS * 2;

/**
 * Convert one of the core's two RGBA screens to little-endian RGB565.
 * The ESP32 firmware receives exactly RGB565_FRAME_BYTES per binary message.
 */
export function rgbaToRgb565(source: Uint8Array, screen: ScreenName): Uint8Array {
  if (source.byteLength < RGBA_FRAME_BYTES) {
    throw new Error(`Incomplete emulator frame: ${source.byteLength} bytes`);
  }
  const output = new Uint8Array(RGB565_FRAME_BYTES);
  const view = new DataView(output.buffer);
  const sourceOffset = screen === "top" ? 0 : SCREEN_PIXELS * 4;

  for (let pixel = 0; pixel < SCREEN_PIXELS; pixel++) {
    const input = sourceOffset + pixel * 4;
    const red = source[input];
    const green = source[input + 1];
    const blue = source[input + 2];
    const color = ((red >> 3) << 11) | ((green >> 2) << 5) | (blue >> 3);
    view.setUint16(pixel * 2, color, true);
  }
  return output;
}
