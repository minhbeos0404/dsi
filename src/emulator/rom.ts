import type { RomMetadata } from "../types";

export const ROM_EXTENSIONS = [".nds", ".dsi", ".srl", ".ids"] as const;
export const MAX_ROM_BYTES = 512 * 1024 * 1024;

export function isRomFile(name: string): boolean {
  const lower = name.toLowerCase();
  return ROM_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

function cleanHeaderText(bytes: Uint8Array): string {
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 0 || bytes[end - 1] === 0x20)) end--;
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, end));
  return text.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

/** Read only the public Nintendo DS header; no ROM data is uploaded or executed here. */
export function parseRomHeader(bytes: Uint8Array, fileName: string): Omit<RomMetadata, "id" | "addedAt"> {
  const fallback = fileName.replace(/\.[^.]+$/, "") || "Untitled game";
  const title = bytes.length >= 0x2c ? cleanHeaderText(bytes.subarray(0x20, 0x2c)) : "";
  const gameCode = bytes.length >= 0x10
    ? cleanHeaderText(bytes.subarray(0x0c, 0x10)) || "----"
    : "----";
  const unitCode = bytes.length > 0x12 ? bytes[0x12] : 0;
  const extension = fileName.toLowerCase().split(".").pop();
  const mode: "DS" | "DSi" = unitCode === 2 || unitCode === 3 || extension === "dsi" || extension === "ids"
    ? "DSi"
    : "DS";

  return {
    name: fileName,
    title: title || fallback,
    gameCode,
    size: bytes.byteLength,
    mode,
  };
}

export function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${size >= 10 || unit === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}

export function makeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `rom-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function downloadBytes(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
