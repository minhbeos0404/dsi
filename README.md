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
  backpressure handling. Codespace relay mode uses TLS and a pairing code;
  direct LAN mode remains available.
- **Firmware:** ESP32-S3 + ILI9341 reference receiver in `firmware/`.
- **Codespaces:** a Node 22 dev container that installs, builds and starts the
  app and its `/relay` WebSocket endpoint on port `5173`.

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
**DSi Link web app** automatically. The container starts Vite in the background
on each start and waits until the app is ready, so you do not need to run the
server manually. Startup output is written to `/tmp/dsi-link-vite.log`. If the
background server cannot start, inspect that log or run `npm run dev` as a
fallback. Do not replace the forwarded URL with `localhost` in your own browser.

For a local checkout with Node 22+, the same commands work with `npm install`,
`npm run dev`, `npm test`, and `npm run build`.

## ESP32 setup

1. Open `firmware/README.md` for the reference wiring and PlatformIO commands.
2. Copy `firmware/include/secrets.example.h` to `firmware/include/secrets.h` and
   add your 2.4 GHz Wi-Fi credentials. The secrets file is Git-ignored.
3. In the Codespace app, open **Wireless**, choose **Codespace relay · WSS**, and
   generate a pairing code. Leave the relay URL blank to use the current preview.
4. Put that same `wss://…/relay` address and pairing code in `RELAY_URL` and
   `RELAY_TOKEN` in the firmware secrets file.
5. Flash with `cd firmware && pio run -t upload` and watch the serial monitor for
   Wi-Fi, NTP and relay pairing messages.
6. Return to **Wireless** and connect. Start a ROM; the browser sends complete
   RGB565 frames and the ESP32 draws the selected screen on its TFT. Audio remains
   in the browser.

The relay runs inside the Vite process on the Codespace preview origin. The
ESP32 connects outbound over WSS, so it does not need to be reachable as a LAN
server from Codespaces. Direct LAN mode is also available for an HTTP preview;
a public HTTPS page cannot open insecure `ws://` to a LAN device.

The reference firmware targets an ESP32-S3 and a 320×240 ILI9341 TFT. Pin and
display settings are in `firmware/platformio.ini`; Wi-Fi credentials, relay URL
and pairing tokens are in `firmware/include/secrets.h`.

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

For a direct connection, the browser sends a JSON `hello` message. For the
Codespace relay, browser and ESP32 first pair with a shared token; the relay
then forwards binary frames and control messages. Frames are exactly **98,304
bytes** (256×192×2, little-endian RGB565). JSON `config`, `ping`, and `stop`
messages control the connection. The firmware returns `ready` (direct mode),
`status`, `pong`, and error messages. Frames are dropped rather than queued
indefinitely so the display does not accumulate latency.

The relay uses TLS, a pairing code, and an in-memory SHA-256 token hash. The
direct link is intended for a trusted local network, not as an Internet-facing
security boundary.

## Development

```sh
npm run typecheck
npm test
npm run build
```

The unit tests cover ROM-header parsing, RGB565 conversion, WebSocket URL
handling, and relay pairing/forwarding. The WASM core and its assets are served
from `public/core/`; the worker is bundled by Vite.

## Third-party software and license

This project is distributed under GPL-3.0-or-later because it incorporates
melonDS-derived code. See `THIRD_PARTY_NOTICES.md` and `licenses/` for the
Pilas-melonDS MPL-2.0 notice, the melonDS GPL notice, and the ESP32 CA-bundle
tooling notice. The WASM binaries are included so Codespaces does not need a
lengthy Emscripten build.
