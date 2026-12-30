# DSi Link

A browser-based Nintendo DS/DSi emulator with a local ROM library and a Wi-Fi
video bridge to an ESP32. The web app uses a real melonDS WebAssembly core; it
does not pretend to emulate a game with a canvas animation.

## What is included

- **Play:** dual 256×192 screens, keyboard, gamepad and touch input, audio,
  pause/reset, save states and battery-save export.
- **Library:** import `.nds`, `.dsi`, `.srl` and `.ids` files into IndexedDB,
  read basic ROM-header metadata, replay or delete them later.
- **DSi support:** experimental DSi mode through the Pilas-melonDS WASM core.
  DS mode uses the core's FreeBIOS fallback. DSi mode requires your own dumped
  BIOS9i, BIOS7i and writable NAND image; see [System files](#system-files).
- **ESP32 Link:** browser-to-ESP32 RGB565 video over WebSocket, with top/bottom
  screen selection, frame-rate control, latency/throughput diagnostics and
  backpressure handling.
- **Firmware:** ESP32-S3 + ILI9341 reference receiver in `firmware/`.
- **Codespaces:** a Node 22 dev container that installs, builds and starts the
  app on port `5173`.

No commercial ROM, BIOS, firmware, NAND dump or cover art is included. Only use
ROMs and system files that you are legally entitled to dump and use.

## Run in GitHub Codespaces

The repository includes `.devcontainer/devcontainer.json`. Open the repository
in GitHub and choose **Code → Codespaces → Create codespace**, or use the GitHub
CLI:

```sh
gh codespace create -r minhbeos0404/dsi -b <your-branch>
```

The container runs:

```sh
npm ci
npm run build
npm run dev -- --host 0.0.0.0
```

Vite listens on `0.0.0.0:5173`; the dev container forwards that port and opens
**DSi Link web app** automatically. If it is not running after a Codespaces
restart, run `npm run dev` in the integrated terminal and open the forwarded
port. Do not replace the forwarded URL with `localhost` in your own browser.

For a local checkout with Node 22+, the same commands work with `npm install`,
`npm run dev`, `npm test`, and `npm run build`.

## ESP32 setup

1. Open `firmware/README.md` for the reference wiring and PlatformIO commands.
2. Copy `firmware/include/secrets.example.h` to `firmware/include/secrets.h`
   and add your 2.4 GHz Wi-Fi credentials. The secrets file is Git-ignored.
3. Flash with `cd firmware && pio run -t upload` and read the IP address from
   the serial monitor.
4. In **Wireless** or **Play → ESP32 Link**, enter that IP and port `81`, then
   connect. Choose the top or bottom screen and a frame rate.
5. Start a ROM. The browser sends complete RGB565 frames; the ESP32 draws the
   selected screen on its TFT. Audio remains in the browser.

**Important network limitation:** browsers block insecure `ws://` connections
from an HTTPS page. A public HTTPS Codespaces preview therefore cannot connect
directly to a plain `ws://` ESP32 on a LAN. Use a local HTTP preview for direct
hardware streaming, or place a TLS (`wss://`) WebSocket gateway in front of the
receiver. The emulator and ROM library themselves work in the Codespaces preview.

The reference firmware targets an ESP32-S3 and a 320×240 ILI9341 TFT. Pin and
display settings are in `firmware/platformio.ini`; Wi-Fi credentials and the
optional pairing token are in `firmware/include/secrets.h`.

## System files

Open **Settings → System files** and add legally obtained dumps. Files are kept
in the browser's IndexedDB, not uploaded to a server or committed to Git.

| File | Expected size / purpose |
| --- | --- |
| DSi BIOS9i | 65,536 bytes |
| DSi BIOS7i | 65,536 bytes |
| DSi NAND | Writable internal-storage dump |
| DSi firmware | Optional DSi firmware dump |
| DS BIOS9 / BIOS7 | 4,096 / 16,384 bytes, optional |
| DS firmware | Optional DS firmware dump |

Changing console mode applies the next time a ROM is loaded. Reload the game
after switching between DS and DSi mode. DSi support is experimental; compatibility
depends on the core and the particular title.

## Controls

| Input | Action |
| --- | --- |
| X / Z | A / B |
| A / S | Y / X |
| Q / W | L / R |
| Arrow keys | D-pad |
| Enter / Backspace | Start / Select |
| Touch lower screen | DS touchscreen |
| Standard gamepad | Supported through Gamepad API |

## WebSocket protocol

The browser sends a JSON `hello` message, then binary frames of exactly
**98,304 bytes** (256×192×2, little-endian RGB565). JSON `config`, `ping`, and
`stop` messages control the connection. The firmware returns `ready`, `status`,
`pong`, and error messages. Frames are dropped rather than queued indefinitely
so the display does not accumulate latency.

The link is designed for a trusted local network, not as an Internet-facing
security boundary.

## Development

```sh
npm run typecheck
npm test
npm run build
```

The unit tests cover ROM-header parsing and RGB565 conversion. The WASM core and
its assets are served from `public/core/`; the worker is bundled by Vite.

## Third-party software and license

This project is distributed under GPL-3.0-or-later because it incorporates
melonDS-derived code. See `THIRD_PARTY_NOTICES.md` and `licenses/` for the
Pilas-melonDS MPL-2.0 notice and the melonDS GPL notice. The WASM binaries are
included so Codespaces does not need a lengthy Emscripten build.
