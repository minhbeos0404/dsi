#pragma once

// Copy this file to firmware/include/secrets.h and fill in your own values.
// secrets.h is ignored by Git.
#define WIFI_SSID "your-2.4-ghz-ssid"
#define WIFI_PASSWORD "your-wifi-password"

// Optional token for direct LAN streaming on ws://<esp32-ip>:81.
#define STREAM_TOKEN "replace-with-a-long-random-token"

// Codespace relay: use the forwarded preview hostname, not localhost.
// Example: wss://your-codespace-5173-abc.app.github.dev/relay
#define RELAY_URL "wss://replace-with-your-codespace-host/relay"
// Use the same long random pairing code generated in the browser.
#define RELAY_TOKEN "replace-with-the-same-long-random-token"
