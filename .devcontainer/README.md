# GitHub Codespaces

Open this repository in GitHub Codespaces. The dev container installs dependencies,
checks a production build, and starts Vite on `0.0.0.0:5173` after each start.
The `5173` port is forwarded automatically and opened as a preview.

If the server is not already running, use the VS Code terminal:

```sh
npm ci
npm run dev
```

Then open the forwarded **DSi Link web app** port. Do not use `localhost` from the
user's browser; use the Codespaces port-forward URL.

For ESP32 hardware streaming, serve this app over the Codespaces HTTP URL and
connect to the ESP32 on the same network where possible. A public HTTPS
Codespaces preview cannot open an insecure `ws://` connection to a LAN device;
use a local HTTP preview or put a TLS WebSocket gateway in front of the ESP32.
