import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronRight,
  CircleHelp,
  Cpu,
  Database,
  FolderDown,
  FolderOpen,
  Gamepad2,
  HardDrive,
  Keyboard,
  LibraryBig,
  LockKeyhole,
  Maximize2,
  Monitor,
  Pause,
  Play,
  RadioTower,
  RotateCcw,
  Save,
  Server,
  Settings2,
  ShieldCheck,
  Signal,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { EmulatorEngine } from "./emulator/engine";
import { downloadBytes, formatBytes, isRomFile } from "./emulator/rom";
import { deleteRom, getRomBytes, importRomFile, listRoms, markRomPlayed } from "./library";
import { Esp32Link } from "./stream/esp32";
import type {
  ConsoleMode,
  CoreSettings,
  EmulatorSnapshot,
  LinkSnapshot,
  Page,
  RomMetadata,
  StreamSettings,
  SystemFileKey,
} from "./types";
import {
  DEFAULT_CORE_SETTINGS,
  INITIAL_EMULATOR_SNAPSHOT,
  INITIAL_LINK_SNAPSHOT,
} from "./types";
import "./styles.css";

const DEFAULT_STREAM_SETTINGS: StreamSettings = {
  host: "",
  port: 81,
  token: "",
  screen: "top",
  fps: 15,
  transport: "relay",
};

function createPairingToken(): string {
  const bytes = new Uint8Array(18);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const SYSTEM_FILE_INFO: Array<{
  key: SystemFileKey;
  label: string;
  detail: string;
  required?: boolean;
}> = [
  { key: "dsiBios9", label: "DSi BIOS9i", detail: "64 KiB ARM9i dump", required: true },
  { key: "dsiBios7", label: "DSi BIOS7i", detail: "64 KiB ARM7i dump", required: true },
  { key: "dsiNand", label: "DSi NAND", detail: "Writable internal storage dump", required: true },
  { key: "dsiFirmware", label: "DSi firmware", detail: "Optional firmware dump" },
  { key: "bios9", label: "DS BIOS9", detail: "4 KiB · optional for DS mode" },
  { key: "bios7", label: "DS BIOS7", detail: "16 KiB · optional for DS mode" },
  { key: "firmware", label: "DS firmware", detail: "Optional DS firmware dump" },
];

const PAGE_COPY: Record<Page, { eyebrow: string; title: string; subtitle: string }> = {
  play: { eyebrow: "PERSONAL CONSOLE", title: "Play", subtitle: "A little console, right in your browser." },
  library: { eyebrow: "YOUR COLLECTION", title: "Game library", subtitle: "Your ROMs, organized and kept on this device." },
  wireless: { eyebrow: "NETWORK OUTPUT", title: "Wireless link", subtitle: "Take one screen beyond the browser." },
  settings: { eyebrow: "CONSOLE PREFERENCES", title: "Settings", subtitle: "Tune the core and manage your system files." },
};

function loadCoreSettings(): CoreSettings {
  try {
    const saved = localStorage.getItem("dsi-link-core-settings");
    if (saved) return { ...DEFAULT_CORE_SETTINGS, ...JSON.parse(saved) } as CoreSettings;
  } catch {
    // Use the safe defaults when storage is unavailable or malformed.
  }
  return DEFAULT_CORE_SETTINGS;
}

function loadStreamSettings(): StreamSettings {
  try {
    const saved = localStorage.getItem("dsi-link-stream-settings");
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<StreamSettings>;
      return {
        ...DEFAULT_STREAM_SETTINGS,
        ...parsed,
        token: "",
        port: Number(parsed.port) || 81,
        fps: Number(parsed.fps) || 15,
        transport: parsed.transport === "direct" ? "direct" : "relay",
      };
    }
  } catch {
    // Use the defaults.
  }
  return DEFAULT_STREAM_SETTINGS;
}

function fileStem(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[^a-z0-9_-]+/gi, "_").slice(0, 48) || "game";
}

function formatDate(value?: string): string {
  if (!value) return "Not played yet";
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function LinkPanel({
  link,
  settings,
  onSettings,
  onConnect,
  onDisconnect,
  onGenerateToken,
}: {
  link: LinkSnapshot;
  settings: StreamSettings;
  onSettings: (patch: Partial<StreamSettings>) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onGenerateToken: () => void;
}) {
  const connected = link.status === "connected";
  const connecting = link.status === "connecting";
  return (
    <aside className="link-panel">
      <div className="panel-heading">
        <div className="panel-icon"><RadioTower size={20} /></div>
        <div>
          <span className="section-kicker">WIRELESS OUTPUT</span>
          <h2>ESP32 Link</h2>
        </div>
        <span className={`link-badge ${link.status}`}>
          <span className="status-dot" />{connected ? "Live" : connecting ? "Connecting" : link.status === "error" ? "Error" : "Offline"}
        </span>
      </div>
      <p className="panel-description">Mirror one DS screen to a TFT display through Wi-Fi, using a secure Codespace relay or a trusted LAN.</p>

      <div className="signal-path" aria-label="Browser to ESP32 signal path">
        <span><Monitor size={15} /> Browser</span><ChevronRight size={14} /><span><Wifi size={15} /> Wi-Fi</span><ChevronRight size={14} /><span><Cpu size={15} /> ESP32</span>
      </div>

      <div className="link-fields">
        <label className="field field-full">
          <span>Connection</span>
          <select value={settings.transport} onChange={(event) => onSettings({ transport: event.target.value as "relay" | "direct" })}>
            <option value="relay">Codespace relay · WSS</option>
            <option value="direct">Direct LAN · WS</option>
          </select>
        </label>
        {settings.transport === "relay" ? (
          <>
            <label className="field field-full">
              <span>Relay URL <em>optional</em></span>
              <div className="input-shell"><Server size={16} /><input value={settings.host} onChange={(event) => onSettings({ host: event.target.value })} placeholder="Uses this Codespace preview" autoComplete="off" /></div>
            </label>
            <label className="field field-full">
              <span>Pairing code</span>
              <input type="text" value={settings.token} onChange={(event) => onSettings({ token: event.target.value })} placeholder="Generate a code, then use it in firmware" autoComplete="off" spellCheck={false} />
            </label>
            <button type="button" className="text-button pairing-button" onClick={onGenerateToken}><LockKeyhole size={14} />Generate a new pairing code</button>
            <p className="field-help">Leave Relay URL blank to use this preview. Configure the same <code>wss://…/relay</code> address and pairing code in the ESP32.</p>
          </>
        ) : (
          <>
            <label className="field field-full">
              <span>Device address</span>
              <div className="input-shell"><Server size={16} /><input value={settings.host} onChange={(event) => onSettings({ host: event.target.value })} placeholder="192.168.1.50" inputMode="decimal" autoComplete="off" /></div>
            </label>
            <div className="field-row">
              <label className="field"><span>Port</span><input type="number" min={1} max={65535} value={settings.port} onChange={(event) => onSettings({ port: Number(event.target.value) })} /></label>
              <label className="field"><span>Token <em>optional</em></span><input type="password" value={settings.token} onChange={(event) => onSettings({ token: event.target.value })} placeholder="LAN only" autoComplete="off" /></label>
            </div>
          </>
        )}
      </div>

      <button className={`button link-connect ${connected ? "button-secondary" : "button-primary"}`} onClick={connected ? onDisconnect : onConnect} disabled={connecting}>
        {connected ? <WifiOff size={17} /> : <Wifi size={17} />}
        {connecting ? "Connecting…" : connected ? "Disconnect" : link.status === "error" ? "Try again" : "Connect to ESP32"}
        {!connected && !connecting && <ChevronRight size={16} className="button-trailing" />}
      </button>

      <div className="link-options">
        <label className="field"><span>Screen</span><select value={settings.screen} onChange={(event) => onSettings({ screen: event.target.value as "top" | "bottom" })}><option value="top">Top screen</option><option value="bottom">Bottom screen</option></select></label>
        <label className="field"><span>Frame rate</span><select value={settings.fps} onChange={(event) => onSettings({ fps: Number(event.target.value) })}><option value={12}>12 fps</option><option value={15}>15 fps</option><option value={24}>24 fps</option><option value={30}>30 fps</option></select></label>
      </div>

      <div className="link-metrics">
        <div><span>Stream</span><strong>{link.fps ? link.fps.toFixed(1) : "—"}<small> fps</small></strong></div>
        <div><span>Latency</span><strong>{link.latency ? `${link.latency}` : "—"}<small> ms</small></strong></div>
        <div><span>Throughput</span><strong>{link.bytesPerSecond ? (link.bytesPerSecond * 8 / 1000000).toFixed(1) : "—"}<small> Mbps</small></strong></div>
        <div><span>Signal</span><strong>{link.rssi ? `${link.rssi}` : "—"}<small> dBm</small></strong></div>
      </div>
      {link.error && <div className="inline-error"><CircleHelp size={15} /><span>{link.error}</span></div>}
      <div className="panel-footnote"><Signal size={14} /><span>RGB565 · WebSocket · relay or trusted LAN<br />{link.framesDropped ? `${link.framesDropped} frames dropped due to backpressure` : "Frames are dropped to keep latency low."}</span></div>
    </aside>
  );
}

export default function App() {
  const [page, setPage] = useState<Page>("play");
  const [roms, setRoms] = useState<RomMetadata[]>([]);
  const [emulator, setEmulator] = useState<EmulatorSnapshot>(INITIAL_EMULATOR_SNAPSHOT);
  const [link, setLink] = useState<LinkSnapshot>(INITIAL_LINK_SNAPSHOT);
  const [coreSettings, setCoreSettings] = useState<CoreSettings>(loadCoreSettings);
  const [streamSettings, setStreamSettings] = useState<StreamSettings>(loadStreamSettings);
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "error" | "info" } | null>(null);
  const [modal, setModal] = useState<"shortcuts" | "hardware" | null>(null);
  const [activeControls, setActiveControls] = useState<Set<number>>(new Set());

  const engineRef = useRef<EmulatorEngine | null>(null);
  const linkRef = useRef<Esp32Link | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const consoleRef = useRef<HTMLDivElement>(null);
  const romInputRef = useRef<HTMLInputElement>(null);
  const stateInputRef = useRef<HTMLInputElement>(null);
  const systemInputRef = useRef<HTMLInputElement>(null);
  const systemKeyRef = useRef<SystemFileKey>("dsiBios9");

  const notify = (message: string, tone: "success" | "error" | "info" = "info") => setToast({ message, tone });

  const refreshRoms = async () => {
    try {
      setRoms(await listRoms());
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not open the ROM library.", "error");
    }
  };

  useEffect(() => {
    void refreshRoms();
    const linkClient = new Esp32Link(loadStreamSettings(), setLink);
    linkRef.current = linkClient;
    const engine = new EmulatorEngine({
      onSnapshot: (patch) => setEmulator((previous) => ({ ...previous, ...patch })),
      onFrame: (frame) => linkRef.current?.sendFrame(frame),
      onAudioChange: setAudioEnabled,
    }, loadCoreSettings());
    engineRef.current = engine;
    void engine.init().catch((error) => notify(error instanceof Error ? error.message : "The emulator could not start.", "error"));
    return () => {
      engine.destroy();
      linkClient.destroy();
      engineRef.current = null;
      linkRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (page === "play") engineRef.current?.attachCanvas(canvasRef.current);
    return () => engineRef.current?.attachCanvas(null);
  }, [page]);

  useEffect(() => {
    linkRef.current?.updateSettings(streamSettings);
    try {
      localStorage.setItem("dsi-link-stream-settings", JSON.stringify({ ...streamSettings, token: "" }));
    } catch {
      // Settings still work for this session without persistence.
    }
  }, [streamSettings]);

  useEffect(() => {
    try {
      localStorage.setItem("dsi-link-core-settings", JSON.stringify(coreSettings));
    } catch {
      // Settings still work for this session without persistence.
    }
  }, [coreSettings]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const updateCoreSettings = (patch: Partial<CoreSettings>) => {
    const next = { ...coreSettings, ...patch };
    setCoreSettings(next);
    engineRef.current?.setSettings(next);
  };

  const updateStreamSettings = (patch: Partial<StreamSettings>) => {
    if (patch.transport && patch.transport !== streamSettings.transport) {
      linkRef.current?.disconnect();
    }
    setStreamSettings((previous) => ({ ...previous, ...patch }));
  };

  const generatePairingToken = () => {
    try {
      updateStreamSettings({ token: createPairingToken() });
      notify("New pairing code generated. Copy it to the ESP32 firmware.", "success");
    } catch {
      notify("This browser could not generate a secure pairing code.", "error");
    }
  };

  const playRom = async (id: string, knownMetadata?: RomMetadata) => {
    const metadata = knownMetadata ?? roms.find((rom) => rom.id === id);
    if (!metadata) return;
    if (emulator.coreStatus === "error") {
      notify("The emulator core failed to start. Reload the page and try again.", "error");
      return;
    }
    try {
      const engine = engineRef.current;
      if (!engine) throw new Error("The emulator is not available yet.");
      setPage("play");
      const bytes = await getRomBytes(id);
      await engine.loadRom(bytes, metadata.name);
      await markRomPlayed(id);
      await refreshRoms();
      notify(`${metadata.title} is ready to play.`, "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load this ROM.", "error");
    }
  };

  const handleFiles = async (files: FileList | File[]) => {
    const selected = Array.from(files);
    if (!selected.length) return;
    for (const file of selected) {
      if (!isRomFile(file.name)) {
        notify(`${file.name} is not a supported ROM. Choose .nds, .dsi, .srl or .ids.`, "error");
        continue;
      }
      try {
        const metadata = await importRomFile(file);
        await refreshRoms();
        notify(`${metadata.title} added to your library.`, "success");
        if (selected.length === 1) await playRom(metadata.id, metadata);
      } catch (error) {
        notify(error instanceof Error ? error.message : `Could not import ${file.name}.`, "error");
      }
    }
  };

  const connectLink = async () => {
    try {
      const client = linkRef.current;
      if (!client) throw new Error("The wireless client is not available yet.");
      await client.connect(streamSettings);
      notify("Connected to the ESP32. Start a game to stream frames.", "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not connect to the ESP32.", "error");
    }
  };

  const disconnectLink = () => {
    linkRef.current?.disconnect();
    notify("ESP32 link disconnected.", "info");
  };

  const holdHandlers = (bit: number) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      engineRef.current?.setButton(bit, true);
      setActiveControls((previous) => new Set(previous).add(bit));
    },
    onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
      engineRef.current?.setButton(bit, false);
      setActiveControls((previous) => { const next = new Set(previous); next.delete(bit); return next; });
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    },
    onPointerCancel: () => {
      engineRef.current?.setButton(bit, false);
      setActiveControls((previous) => { const next = new Set(previous); next.delete(bit); return next; });
    },
    onLostPointerCapture: () => {
      engineRef.current?.setButton(bit, false);
      setActiveControls((previous) => { const next = new Set(previous); next.delete(bit); return next; });
    },
    onContextMenu: (event: ReactPointerEvent<HTMLButtonElement>) => event.preventDefault(),
  });

  const controlClass = (bit: number) => activeControls.has(bit) ? "control-button active" : "control-button";

  const canvasPointer = (event: ReactPointerEvent<HTMLCanvasElement>, active: boolean) => {
    if (!emulator.romLoaded || emulator.paused) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(255, Math.floor((event.clientX - rect.left) * 256 / rect.width)));
    const y = Math.floor((event.clientY - rect.top) * 384 / rect.height);
    if (active && y >= 192) engineRef.current?.touch(x, y - 192, true);
    else engineRef.current?.touch(0, 0, false);
  };

  const saveState = async () => {
    try {
      const bytes = await engineRef.current?.createSaveState();
      if (!bytes) return;
      downloadBytes(bytes, `${fileStem(emulator.romName || "dsi-link")}-${Date.now()}.dsv`);
      notify("Save state exported.", "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save the game.", "error");
    }
  };

  const loadState = async (file?: File) => {
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await engineRef.current?.loadSaveState(bytes);
      notify("Save state loaded.", "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load the save state.", "error");
    } finally {
      if (stateInputRef.current) stateInputRef.current.value = "";
    }
  };

  const exportSave = async () => {
    try {
      const bytes = await engineRef.current?.exportSave();
      if (!bytes) return;
      downloadBytes(bytes, `${fileStem(emulator.romName || "dsi-link")}.sav`);
      notify("Battery save exported.", "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "No battery save is available yet.", "error");
    }
  };

  const chooseSystemFile = (key: SystemFileKey) => {
    systemKeyRef.current = key;
    systemInputRef.current?.click();
  };

  const saveSystemFile = async (file?: File) => {
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await engineRef.current?.saveSystemFile(systemKeyRef.current, bytes);
      notify(`${SYSTEM_FILE_INFO.find((item) => item.key === systemKeyRef.current)?.label} saved locally.`, "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save the system file.", "error");
    } finally {
      if (systemInputRef.current) systemInputRef.current.value = "";
    }
  };

  const exportImage = async (kind: "nand" | "sd" | "dldi") => {
    try {
      const bytes = await engineRef.current?.exportImage(kind);
      if (!bytes) return;
      downloadBytes(bytes, `dsi-link-${kind}.img`);
      notify(`${kind.toUpperCase()} image exported.`, "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "That image is not stored yet.", "error");
    }
  };

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void consoleRef.current?.requestFullscreen?.();
  };

  const dropProps = {
    onDragOver: (event: React.DragEvent) => { event.preventDefault(); setDragging(true); },
    onDragLeave: () => setDragging(false),
    onDrop: (event: React.DragEvent) => { event.preventDefault(); setDragging(false); void handleFiles(event.dataTransfer.files); },
  };

  const renderLinkPanel = () => <LinkPanel link={link} settings={streamSettings} onSettings={updateStreamSettings} onConnect={() => void connectLink()} onDisconnect={disconnectLink} onGenerateToken={generatePairingToken} />;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand" onClick={() => setPage("play")} role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter") setPage("play"); }}>
          <div className="brand-mark"><span>dsi</span><i>/</i><span>link</span></div>
          <p>POCKET EMULATION LAB</p>
        </div>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={page === "play" ? "active" : ""} onClick={() => setPage("play")}><Gamepad2 size={19} /><span>Play</span><small>01</small></button>
          <button className={page === "library" ? "active" : ""} onClick={() => setPage("library")}><LibraryBig size={19} /><span>Library</span><small>{roms.length.toString().padStart(2, "0")}</small></button>
          <button className={page === "wireless" ? "active" : ""} onClick={() => setPage("wireless")}><RadioTower size={19} /><span>Wireless</span><small>02</small></button>
          <button className={page === "settings" ? "active" : ""} onClick={() => setPage("settings")}><Settings2 size={19} /><span>Settings</span><small>03</small></button>
        </nav>
        <div className="sidebar-spacer" />
        <div className="privacy-card"><ShieldCheck size={19} /><div><strong>Private by design</strong><p>ROMs and saves stay in this browser.</p></div></div>
        <div className="sidebar-meta"><span className="status-dot" /><span>melonDS WASM</span><small>v0.1</small></div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div className="page-heading"><span className="eyebrow">{PAGE_COPY[page].eyebrow}</span><h1>{PAGE_COPY[page].title}</h1><p>{PAGE_COPY[page].subtitle}</p></div>
          <div className="topbar-actions">
            <span className={`core-status ${emulator.coreStatus}`}><span className="status-dot" />{emulator.coreStatus === "ready" ? "Core ready" : emulator.coreStatus === "error" ? "Core error" : "Starting core"}</span>
            <button className="button button-primary load-rom-button" onClick={() => romInputRef.current?.click()}><Upload size={17} />Load ROM</button>
            <button className="icon-button help-button" aria-label="Keyboard shortcuts" onClick={() => setModal("shortcuts")}><CircleHelp size={19} /></button>
          </div>
        </header>

        <div className="page-content">
          {page === "play" && (
            <section className="play-layout">
              <div className="emulator-column">
                <div className="section-heading"><div><span className="section-kicker">NOW PLAYING</span><h2>{emulator.romName || "Ready when you are"}</h2></div><div className="stage-actions"><span className="mode-chip">{coreSettings.consoleMode === "dsi" ? "DSi MODE" : "DS MODE"}</span><button className="icon-button" aria-label="Fullscreen" onClick={fullscreen}><Maximize2 size={17} /></button></div></div>
                <div className={`emulator-stage ${dragging ? "dragging" : ""}`} {...dropProps}>
                  <div className="stage-orbit orbit-one" /><div className="stage-orbit orbit-two" />
                  <div className="console" ref={consoleRef}>
                    <div className="console-brand"><span>DSi <b>LINK</b></span><i className={emulator.romLoaded && !emulator.paused ? "on" : ""} /></div>
                    <div className="screen-bezel">
                      <canvas ref={canvasRef} className="game-canvas" aria-label="Nintendo DS dual screens" onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); canvasPointer(event, true); }} onPointerMove={(event) => { if (event.buttons === 1) canvasPointer(event, true); }} onPointerUp={(event) => { engineRef.current?.touch(0, 0, false); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }} onPointerCancel={(event) => { engineRef.current?.touch(0, 0, false); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }} />
                      <div className="screen-divider" />
                      {!emulator.romLoaded && <div className="screen-overlay"><div className="overlay-symbol"><Gamepad2 size={28} /></div><span className="section-kicker">YOUR NEXT ADVENTURE</span><h3>Drop a game to begin</h3><p>Load a ROM you own.<br />No downloads, no accounts.</p><button className="button button-lime" onClick={() => romInputRef.current?.click()}><FolderOpen size={16} />Choose a ROM</button></div>}
                      {emulator.romLoaded && emulator.paused && <div className="paused-overlay"><Pause size={25} /><strong>Paused</strong><span>Press resume to continue</span></div>}
                      {emulator.coreStatus === "error" && <div className="paused-overlay error-overlay"><CircleHelp size={25} /><strong>Core unavailable</strong><span>{emulator.error}</span></div>}
                    </div>
                    <div className="shoulder-row"><button className={controlClass(9)} {...holdHandlers(9)}>L</button><span /><button className={controlClass(8)} {...holdHandlers(8)}>R</button></div>
                    <div className="console-controls">
                      <div className="dpad" aria-label="Directional pad"><button aria-label="Up" className={`${controlClass(6)} dpad-up`} {...holdHandlers(6)}><ArrowUp size={17} /></button><button aria-label="Left" className={`${controlClass(5)} dpad-left`} {...holdHandlers(5)}><ArrowLeft size={17} /></button><span className="dpad-center" /><button aria-label="Right" className={`${controlClass(4)} dpad-right`} {...holdHandlers(4)}><ArrowRight size={17} /></button><button aria-label="Down" className={`${controlClass(7)} dpad-down`} {...holdHandlers(7)}><ArrowDown size={17} /></button></div>
                      <div className="face-buttons"><button aria-label="Y" className={`${controlClass(11)} face-y`} {...holdHandlers(11)}>Y</button><button aria-label="X" className={`${controlClass(10)} face-x`} {...holdHandlers(10)}>X</button><button aria-label="B" className={`${controlClass(1)} face-b`} {...holdHandlers(1)}>B</button><button aria-label="A" className={`${controlClass(0)} face-a`} {...holdHandlers(0)}>A</button></div>
                    </div>
                    <div className="console-bottom-row"><div><button className={controlClass(2)} {...holdHandlers(2)}>SELECT</button><button className={controlClass(3)} {...holdHandlers(3)}>START</button></div><span className="console-speaker">••••••••</span></div>
                  </div>
                  <div className="stage-caption"><span><Keyboard size={14} /> X / Z / A / S to play</span><span>256 × 192 · dual screen</span></div>
                </div>
                <div className="play-toolbar">
                  <button className="button button-secondary" disabled={!emulator.romLoaded} onClick={() => emulator.paused ? engineRef.current?.resume() : engineRef.current?.pause()}>{emulator.paused ? <Play size={16} /> : <Pause size={16} />}{emulator.paused ? "Resume" : "Pause"}</button>
                  <button className="button button-quiet" disabled={!emulator.romLoaded} onClick={() => void engineRef.current?.reset().then(() => notify("Console reset.", "success")).catch((error) => notify(error.message, "error"))}><RotateCcw size={16} />Reset</button>
                  <button className="button button-quiet" onClick={() => void engineRef.current?.toggleAudio()}>{audioEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}{audioEnabled ? "Audio on" : "Audio off"}</button>
                  <span className="toolbar-spacer" />
                  <button className="button button-quiet" disabled={!emulator.romLoaded} onClick={() => void saveState()}><Save size={16} />Save state</button>
                  <button className="button button-quiet" disabled={!emulator.romLoaded} onClick={() => stateInputRef.current?.click()}><FolderDown size={16} />Load state</button>
                </div>
                <div className="stats-strip"><div><span>FRAME RATE</span><strong>{emulator.fps ? emulator.fps.toFixed(1) : "—"} <small>fps</small></strong></div><div><span>SPEED</span><strong>{emulator.speed ? `${emulator.speed}%` : "—"}</strong></div><div><span>SAVE DATA</span><strong>{emulator.saveStatus}</strong></div><div><span>CORE</span><strong>{coreSettings.consoleMode === "dsi" ? "DSi / experimental" : "DS / stable"}</strong></div></div>
              </div>
              {renderLinkPanel()}
            </section>
          )}

          {page === "library" && (
            <section className="library-page">
              <div className="library-intro"><div><span className="section-kicker">LOCAL COLLECTION</span><h2>Games, ready when you are.</h2><p>Import a cartridge dump once. DSi Link keeps it in this browser for your next session.</p></div><button className="button button-primary" onClick={() => romInputRef.current?.click()}><Upload size={17} />Import ROM</button></div>
              <div className={`dropzone ${dragging ? "dragging" : ""}`} {...dropProps}><div className="dropzone-icon"><FolderOpen size={28} /></div><h3>Drop your DS or DSi ROM here</h3><p>.nds · .dsi · .srl · .ids <span>·</span> up to 512 MB</p><button className="text-button" onClick={() => romInputRef.current?.click()}>Browse your files <ChevronRight size={15} /></button></div>
              {roms.length === 0 ? <div className="empty-library"><div className="empty-library-art"><LibraryBig size={32} /><span>＋</span></div><div><h3>Your library is waiting</h3><p>No games here yet. Add a ROM you own and it will appear in this collection.</p></div><span className="empty-note"><LockKeyhole size={14} /> Nothing is uploaded</span></div> : <div className="rom-grid">{roms.map((rom, index) => <article className="rom-card" key={rom.id}><div className={`rom-cover cover-${index % 4}`}><span className="cover-grid" /><span className="cover-initials">{rom.title.slice(0, 2).toUpperCase()}</span><span className="cover-mode">{rom.mode}</span><span className="cover-line" /></div><div className="rom-card-body"><div className="rom-card-title"><div><h3>{rom.title}</h3><p>{rom.gameCode} · {formatBytes(rom.size)}</p></div><button className="icon-button danger" aria-label={`Delete ${rom.title}`} onClick={() => void deleteRom(rom.id).then(refreshRoms).then(() => notify("ROM removed from the library.", "info")).catch((error) => notify(error.message, "error"))}><Trash2 size={16} /></button></div><div className="rom-card-meta"><span>{rom.mode === "DSi" ? "DSi compatible" : "Nintendo DS"}</span><span>{formatDate(rom.lastPlayed || rom.addedAt)}</span></div><button className="button button-secondary rom-play" onClick={() => void playRom(rom.id)} disabled={emulator.coreStatus !== "ready"}><Play size={15} />Play game<ChevronRight size={15} /></button></div></article>)}</div>}
              <div className="library-note"><ShieldCheck size={17} /><div><strong>Only your files, only on your device.</strong><p>DSi Link does not include commercial ROMs, BIOS dumps or firmware. Import legally obtained dumps to get started.</p></div></div>
            </section>
          )}

          {page === "wireless" && (
            <section className="wireless-page">
              <div className="wireless-intro"><div><span className="section-kicker">FROM SCREEN TO SIGNAL</span><h2>Your console, on the network.</h2><p>The browser emulates the game. The ESP32 receives raw pixels and draws them to a compatible TFT — no separate ESP32 server required.</p></div><span className="wireless-illustration"><RadioTower size={38} /><i /><i /><i /></span></div>
              <div className="setup-steps"><article><span>01</span><div><h3>Flash the receiver</h3><p>Build and upload the included Arduino firmware with PlatformIO.</p><pre><code>cd firmware{'\n'}pio run -t upload</code></pre></div></article><article><span>02</span><div><h3>Pair the receiver</h3><p>Generate a pairing code here, then put the preview's relay URL and code in the firmware secrets.</p><div className="step-detail"><Wifi size={16} /> Outbound secure WSS</div></div></article><article><span>03</span><div><h3>Connect & play</h3><p>Wait for relay pairing in the serial monitor, then connect in ESP32 Link and choose a screen.</p><button className="text-button" onClick={() => setPage("play")}>Open ESP32 Link <ChevronRight size={15} /></button></div></article></div>
              <div className="wireless-lower"><div className="hardware-card"><div className="card-heading"><div><span className="section-kicker">REFERENCE HARDWARE</span><h3>ESP32 + ILI9341 TFT</h3></div><Cpu size={22} /></div><p>The included firmware targets an ESP32-S3 with a 320×240 ILI9341 display. Pin assignments are configurable in <code>firmware/platformio.ini</code>.</p><dl><div><dt>Video</dt><dd>256×192 RGB565</dd></div><div><dt>Transport</dt><dd>WebSocket · relay or port 81</dd></div><div><dt>Audio</dt><dd>Stays in the browser</dd></div><div><dt>Security</dt><dd>Pairing code + TLS relay</dd></div></dl><button className="text-button" onClick={() => setModal("hardware")}>Wiring & protocol notes <ChevronRight size={15} /></button></div>{renderLinkPanel()}</div>
            </section>
          )}

          {page === "settings" && (
            <section className="settings-page">
              <div className="settings-grid"><div className="settings-card"><div className="card-heading"><div><span className="section-kicker">EMULATION</span><h3>Console mode</h3></div><Settings2 size={21} /></div><label className="field"><span>Core mode</span><select value={coreSettings.consoleMode} onChange={(event) => updateCoreSettings({ consoleMode: event.target.value as ConsoleMode })}><option value="nds">Nintendo DS · stable</option><option value="dsi">Nintendo DSi · experimental</option></select></label><p className="field-help">DSi mode needs your own dumped BIOS and NAND files. DS mode uses the core's built-in FreeBIOS fallback.</p><div className="setting-row"><div><strong>DSP HLE</strong><span>Higher-level DSP emulation</span></div><button role="switch" aria-checked={coreSettings.dspHle} className={`toggle ${coreSettings.dspHle ? "on" : ""}`} onClick={() => updateCoreSettings({ dspHle: !coreSettings.dspHle })}><span /></button></div><div className="setting-row"><div><strong>Direct boot</strong><span>Skip the firmware menu</span></div><button role="switch" aria-checked={coreSettings.directBoot} className={`toggle ${coreSettings.directBoot ? "on" : ""}`} onClick={() => updateCoreSettings({ directBoot: !coreSettings.directBoot })}><span /></button></div></div><div className="settings-card"><div className="card-heading"><div><span className="section-kicker">SAVE YOUR PLACE</span><h3>Save data</h3></div><Database size={21} /></div><p className="field-help">Save states are files you control. Battery saves are also stored in the emulator's browser filesystem.</p><div className="settings-button-list"><button className="button button-secondary" disabled={!emulator.romLoaded} onClick={() => void saveState()}><Save size={16} />Export save state</button><button className="button button-secondary" disabled={!emulator.romLoaded} onClick={() => stateInputRef.current?.click()}><FolderDown size={16} />Import save state</button><button className="button button-secondary" disabled={!emulator.romLoaded} onClick={() => void exportSave()}><HardDrive size={16} />Export battery save</button></div><div className="storage-row"><span>DSi NAND</span><strong>{emulator.storage.nand ? formatBytes(emulator.storage.nand) : "Not stored"}</strong>{emulator.storage.nand > 0 && <button onClick={() => void exportImage("nand")}>Export</button>}</div><div className="storage-row"><span>DSi SD</span><strong>{emulator.storage.sd ? formatBytes(emulator.storage.sd) : "Disabled"}</strong>{emulator.storage.sd > 0 && <button onClick={() => void exportImage("sd")}>Export</button>}</div></div></div>
              <div className="settings-card system-files-card"><div className="card-heading"><div><span className="section-kicker">YOUR DUMPS</span><h3>System files</h3></div><ShieldCheck size={21} /></div><p className="field-help">Files are validated and persisted in IndexedDB. They never leave this browser. DSi mode requires BIOS9i, BIOS7i and a writable NAND dump.</p><div className="system-file-grid">{SYSTEM_FILE_INFO.map((item) => <div className="system-file-item" key={item.key}><div className="file-icon"><HardDrive size={18} /></div><div><strong>{item.label}{item.required && <span>Required for DSi</span>}</strong><p>{item.detail}</p><small className={emulator.systemFiles[item.key] ? "present" : ""}>{emulator.systemFiles[item.key] ? `${formatBytes(emulator.systemFiles[item.key])} · stored` : "Not stored"}</small></div><button className="button button-quiet" onClick={() => chooseSystemFile(item.key)}><Upload size={15} />{emulator.systemFiles[item.key] ? "Replace" : "Add"}</button></div>)}</div></div>
              <div className="settings-footnote"><CircleHelp size={16} /><span>Changing console mode applies the next time a ROM is loaded. Reload your game after switching modes.</span></div>
            </section>
          )}
        </div>
      </main>

      <input ref={romInputRef} className="visually-hidden" type="file" accept=".nds,.dsi,.srl,.ids" multiple onChange={(event) => { void handleFiles(event.target.files ?? []); event.target.value = ""; }} />
      <input ref={stateInputRef} className="visually-hidden" type="file" accept=".dsv,.sav,.state" onChange={(event) => void loadState(event.target.files?.[0])} />
      <input ref={systemInputRef} className="visually-hidden" type="file" accept=".bin,.nand,.img" onChange={(event) => void saveSystemFile(event.target.files?.[0])} />

      {toast && <div className={`toast ${toast.tone}`} role="status">{toast.tone === "success" ? <Check size={17} /> : toast.tone === "error" ? <CircleHelp size={17} /> : <ShieldCheck size={17} />}<span>{toast.message}</span><button aria-label="Dismiss" onClick={() => setToast(null)}><X size={15} /></button></div>}

      {modal && <div className="modal-backdrop" onClick={() => setModal(null)}><div className="modal" role="dialog" aria-modal="true" aria-label={modal === "shortcuts" ? "Keyboard shortcuts" : "Hardware notes"} onClick={(event) => event.stopPropagation()}><div className="modal-heading"><div><span className="section-kicker">DSi LINK FIELD GUIDE</span><h2>{modal === "shortcuts" ? "Controls & shortcuts" : "Hardware & protocol"}</h2></div><button className="icon-button" aria-label="Close" onClick={() => setModal(null)}><X size={19} /></button></div>{modal === "shortcuts" ? <div className="shortcut-grid"><div><kbd>X</kbd><span>A button</span></div><div><kbd>Z</kbd><span>B button</span></div><div><kbd>A</kbd><span>Y button</span></div><div><kbd>S</kbd><span>X button</span></div><div><kbd>Q / W</kbd><span>L / R shoulder</span></div><div><kbd>Enter</kbd><span>Start</span></div><div><kbd>Backspace</kbd><span>Select</span></div><div><kbd>Arrows</kbd><span>D-pad</span></div></div> : <div className="hardware-notes"><p><strong>Reference board:</strong> ESP32-S3 + 320×240 ILI9341 TFT. The firmware draws the selected 256×192 screen and centers it on the display.</p><p><strong>Wire:</strong> configure CS, DC, reset, backlight, MOSI, MISO and SCK in <code>firmware/platformio.ini</code>. Use 3.3 V logic and a common ground.</p><p><strong>Protocol:</strong> JSON control messages followed by binary RGB565 frames. Each frame is exactly 98,304 bytes. Audio remains in the browser.</p><p><strong>Codespace relay:</strong> choose Codespace relay · WSS, generate a pairing code, and use the same pairing code in the ESP32 firmware. The relay uses this preview's <code>wss://…/relay</code> address. Direct LAN mode requires an HTTP preview because browsers block <code>ws://</code> from HTTPS pages.</p></div>}<button className="button button-primary modal-done" onClick={() => setModal(null)}>Got it</button></div></div>}
    </div>
  );
}
