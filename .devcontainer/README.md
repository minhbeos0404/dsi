# GitHub Codespaces

Open this repository in GitHub Codespaces. The dev container installs dependencies,
checks a production build, and starts Vite on `0.0.0.0:5173` after each start.
The `5173` port is forwarded automatically and opened as a preview. Codespaces
hosts the browser/DSi app and its relay; the ESP32-S3 is a separate Wi-Fi display
receiver.

The container starts Vite automatically in the background on each start and
waits for the app to become ready. Open the forwarded **DSi Link web app** port;
you do not need to run `npm run dev` manually. If startup fails, check
`/tmp/dsi-link-vite.log` or use `npm run dev` as a
fallback. Do not use `localhost` from the user's browser; use the Codespaces
port-forward URL.

For ESP32 hardware streaming, choose **Codespace relay · WSS** in **Wireless**,
generate a pairing code, and configure the same `wss://…/relay` URL and token in
`firmware/include/secrets.h`. The ESP32 connects outbound over WSS to the Vite
relay. See `firmware/README.md` for flashing and TLS details.

Direct LAN mode is a fallback for an HTTP preview. A public HTTPS Codespaces
page cannot open an insecure `ws://` connection to a LAN device.
