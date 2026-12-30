# ESP32-S3 receiver firmware

This is the hardware half of DSi Link. The Codespaces browser runs the emulator;
the ESP32-S3 only receives complete 256×192 screens as little-endian RGB565 and
draws them to an ILI9341 TFT. It does not emulate a console and does not need a
ROM.

## Reference hardware

- ESP32-S3 DevKitC-1 (PSRAM recommended; internal RAM also works)
- 320×240 ILI9341 SPI TFT, 3.3 V logic
- A 2.4 GHz Wi-Fi network with Internet access for the outbound TLS relay

The default pins in `platformio.ini` are MOSI 13, MISO 16, SCK 14, CS 10, DC 11,
RESET 12 and backlight 15. Change the `TFT_*` build flags for your wiring. If
your TFT-eSPI installation uses a custom `User_Setup.h`, apply the same driver,
resolution, pin and frequency settings there instead.

## Codespace relay setup

The relay is part of the Vite server, so Codespaces hosts only the browser app;
there is no second public server to deploy. The ESP32 makes an outbound WSS
connection to that relay.

1. In Codespaces, run `npm ci` and `npm run dev`, then open the forwarded HTTPS
   preview for port `5173`.
2. Open **Wireless** (or **Play → ESP32 Link**) and choose **Codespace relay ·
   WSS**. Leave **Relay URL** blank to use the current preview, or paste its
   full `https://…`/`wss://…` address. Click **Generate a new pairing code**.
3. Copy `include/secrets.example.h` to `include/secrets.h`. Set your Wi-Fi
   credentials, set `RELAY_URL` to the same preview address with `/relay` (for
   example `wss://your-codespace-5173-abc.app.github.dev/relay`), and set
   `RELAY_TOKEN` to the exact pairing code. Do not use `localhost` in the
   firmware URL.
4. Build and flash from this directory:

   ```sh
   pio run -t upload
   pio device monitor
   ```

5. Wait for Wi-Fi, NTP and `Paired with the Codespace relay` in the serial
   monitor. Return to the browser and click **Connect to ESP32**. The browser
   reports **Live** only after the relay has paired both sides.

`include/secrets.h` is ignored by Git. The pairing code is sent in the WebSocket
hello message, not in the URL; the Node relay stores only a SHA-256 hash of it.
The firmware uses the embedded CA bundle and synchronizes its clock with NTP;
it does not call `setInsecure()`.

If the preview is restarted, its forwarded hostname can change. Update
`RELAY_URL` in the firmware and flash again if necessary. Codespaces must
forward WebSocket traffic for the preview port; if the browser cannot open the
relay socket, check that port forwarding and try the forwarded preview again.

## Direct LAN fallback

The firmware also starts a direct WebSocket server on port `81`. In the browser
choose **Direct LAN · WS**, enter the ESP32 IP and port `81`, and use the optional
`STREAM_TOKEN`. A browser on an HTTPS Codespace page cannot open insecure
`ws://` to a LAN device, so use an HTTP preview for this fallback. To disable the
outbound relay entirely, define `RELAY_ENABLED` as `0` in `secrets.h` or edit
`src/config.h`.

## TLS CA bundle

`data/cert/x509_crt_bundle.bin` is a required build input embedded into the
firmware. The PlatformIO pre-build script `tools/embed_ca_bundle.py` generates
`include/ca_bundle.h` as a C array, avoiding checkout-path-dependent linker
symbols. The bundle contains public root certificates and no private keys. The
included `tools/gen_crt_bundle.py` is Espressif's Apache-2.0 bundle generator.
To refresh the bundle from a local CA PEM file, run from `firmware/`:

```sh
python3 -m venv .venv
.venv/bin/pip install cryptography
cp /etc/ssl/certs/ca-certificates.crt /tmp/cacert.pem
.venv/bin/python tools/gen_crt_bundle.py -i /tmp/cacert.pem
mv x509_crt_bundle data/cert/x509_crt_bundle.bin
```

Keep the bundle and the ESP32 Arduino core reasonably current. Certificate
rotation or an incorrect device clock can prevent the WSS handshake.

## Browser protocol

For direct LAN, the browser opens `ws://<esp32-ip>:81`, sends a JSON `hello`,
and receives `ready`. For Codespace relay mode, both sides send a relay hello;
the relay pairs them by token, sends `ready` to the browser and `relayReady` plus
`config` to the ESP32, then forwards messages unchanged.

After pairing, the browser sends binary messages of exactly **98,304 bytes**.
Each message is one 256×192 RGB565 frame, little-endian, with no header. JSON
`config`, `ping`, and `stop` messages control the link. The firmware returns
`status` and `pong` JSON messages through the same path. Audio stays in the
browser rather than being sent to the TFT board.

The direct link is intended for a trusted LAN. The relay adds TLS and pairing,
but it is not a substitute for securing your Wi-Fi network or Codespace account.
