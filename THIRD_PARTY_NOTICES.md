# Third-party notices

## Pilas-melonDS

- Upstream: https://github.com/pixelkat5/pilas-melonds
- Source revision used for the included web assets: `c5897abae8c7c95d4ff19b6befe2325bb860f699`
- Included files: `public/core/pilas-melonds-core.js`,
  `public/core/pilas-melonds-core.wasm`, `public/core/audio-worklet.js`, and
  the derived worker/storage bridge in `src/emulator/`.
- Upstream license: Mozilla Public License 2.0; see `licenses/MPL-2.0.txt`.
- The upstream project describes its DSi mode as experimental and requires
  user-provided DSi system files for DSi operation.

## melonDS

- Upstream: https://github.com/JesseTG/melonDS
- melonDS-derived emulator code is distributed under GNU GPL version 3 or later;
  see `licenses/GPL-3.0.txt`.
- This repository's overall license is GPL-3.0-or-later. No endorsement by the
  melonDS authors or Nintendo is implied.

## Runtime libraries

The web app uses React, Lucide, Vite, Vitest and ws under their respective
licenses. The ESP32 firmware uses Arduino-ESP32, WebSockets, TFT_eSPI and
ArduinoJson under their respective licenses. PlatformIO resolves those
dependencies when the firmware is built.

## ESP32 CA bundle tooling

- `firmware/tools/gen_crt_bundle.py` is derived from Espressif's ESP-IDF
  `gen_crt_bundle.py`; its Apache-2.0 license header is retained and the license
  is included in `licenses/Apache-2.0.txt`.
- `firmware/data/cert/x509_crt_bundle.bin` is generated from public root
  certificates for TLS server verification. It contains no private keys.

No ROM, BIOS, firmware image, NAND image, save file or commercial artwork is
bundled in this repository.
