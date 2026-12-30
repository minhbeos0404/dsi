# ESP32 receiver firmware

This is the hardware half of DSi Link. It receives one complete 256×192 screen
from the browser as little-endian RGB565 over a WebSocket and draws it to an
ILI9341 TFT. It does not emulate a console and does not need a ROM.

## Reference hardware

- ESP32-S3 DevKitC-1 (PSRAM recommended; internal RAM also works)
- 320×240 ILI9341 SPI TFT, 3.3 V logic
- The same 2.4 GHz Wi-Fi network as the computer running the browser

The default pins in `platformio.ini` are MOSI 13, MISO 16, SCK 14, CS 10, DC 11,
RESET 12 and backlight 15. Change the `TFT_*` build flags for your wiring. If
your TFT-eSPI installation uses a custom `User_Setup.h`, apply the same driver,
resolution, pin and frequency settings there instead.

## Configure and flash

```sh
cd firmware
cp include/secrets.example.h include/secrets.h
# Edit include/secrets.h with your Wi-Fi credentials and optional token.
pio run -t upload
pio device monitor
```

`include/secrets.h` is ignored by Git. The serial monitor prints the IP address
at 115200 baud. Open `http://<esp32-ip>/api/status` to inspect the receiver, or
enter `ws://<esp32-ip>:81` in DSi Link's device address field with port `81`.

## Browser protocol

1. Browser opens a WebSocket and sends a JSON `hello` message with protocol
   version, optional token, screen and frame rate.
2. Firmware replies with `ready`.
3. Browser sends binary messages of exactly **98,304 bytes**. Each message is
   one 256×192 RGB565 frame, little-endian, with no header.
4. JSON `config`, `ping`, and `stop` messages control the link. Firmware sends
   `status` and `pong` JSON messages.

The stream is intentionally intended for a trusted LAN. It is not Internet-
facing video security. A public HTTPS Codespaces page cannot open an insecure
`ws://` connection to a LAN ESP32; use a local HTTP preview or a TLS WebSocket
gateway. Audio stays in the browser rather than being sent to the TFT board.
