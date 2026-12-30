export type Page = "play" | "library" | "wireless" | "settings";
export type ConsoleMode = "nds" | "dsi";
export type ScreenName = "top" | "bottom";

export interface CoreSettings {
  consoleMode: ConsoleMode;
  dspHle: boolean;
  directBoot: boolean;
  dsiSd: { enabled: boolean; size: number; auto: boolean };
  dldi: { enabled: boolean; size: number; auto: boolean };
}

export interface RomMetadata {
  id: string;
  name: string;
  title: string;
  gameCode: string;
  size: number;
  mode: "DS" | "DSi";
  addedAt: string;
  lastPlayed?: string;
}

export type SystemFileKey =
  | "bios9"
  | "bios7"
  | "firmware"
  | "dsiBios9"
  | "dsiBios7"
  | "dsiFirmware"
  | "dsiNand"
  | "dsiSd"
  | "dldiSd";

export type SystemFileSizes = Record<SystemFileKey, number>;

export interface EmulatorSnapshot {
  coreStatus: "loading" | "ready" | "error";
  romName: string;
  romLoaded: boolean;
  paused: boolean;
  loading: boolean;
  fps: number;
  speed: number;
  saveStatus: string;
  error: string;
  systemFiles: SystemFileSizes;
  storage: { nand: number; sd: number; dldi: number };
}

export type StreamTransport = "relay" | "direct";

export interface StreamSettings {
  host: string;
  port: number;
  token: string;
  screen: ScreenName;
  fps: number;
  transport: StreamTransport;
}

export type LinkStatus = "disconnected" | "connecting" | "connected" | "error";

export interface LinkSnapshot {
  status: LinkStatus;
  error: string;
  device: string;
  fps: number;
  latency: number;
  bytesPerSecond: number;
  rssi: number;
  framesSent: number;
  framesDropped: number;
}

export const DEFAULT_CORE_SETTINGS: CoreSettings = {
  consoleMode: "nds",
  dspHle: true,
  directBoot: true,
  dsiSd: { enabled: false, size: 128, auto: false },
  dldi: { enabled: false, size: 128, auto: false },
};

export const EMPTY_SYSTEM_FILES: SystemFileSizes = {
  bios9: 0,
  bios7: 0,
  firmware: 0,
  dsiBios9: 0,
  dsiBios7: 0,
  dsiFirmware: 0,
  dsiNand: 0,
  dsiSd: 0,
  dldiSd: 0,
};

export const INITIAL_EMULATOR_SNAPSHOT: EmulatorSnapshot = {
  coreStatus: "loading",
  romName: "",
  romLoaded: false,
  paused: true,
  loading: false,
  fps: 0,
  speed: 0,
  saveStatus: "—",
  error: "",
  systemFiles: { ...EMPTY_SYSTEM_FILES },
  storage: { nand: 0, sd: 0, dldi: 0 },
};

export const INITIAL_LINK_SNAPSHOT: LinkSnapshot = {
  status: "disconnected",
  error: "",
  device: "ESP32",
  fps: 0,
  latency: 0,
  bytesPerSecond: 0,
  rssi: 0,
  framesSent: 0,
  framesDropped: 0,
};
