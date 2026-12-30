#pragma once

// Copy secrets.example.h to secrets.h for credentials. Never commit that file.
#if __has_include("secrets.h")
#include "secrets.h"
#endif

#ifndef WIFI_SSID
#define WIFI_SSID ""
#endif
#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD ""
#endif
#ifndef STREAM_TOKEN
#define STREAM_TOKEN ""
#endif

// Set RELAY_ENABLED to 0 to build the direct-LAN-only receiver.
#ifndef RELAY_ENABLED
#define RELAY_ENABLED 1
#endif
// A full wss:// (or https://) URL for the Vite/Codespace relay.
#ifndef RELAY_URL
#define RELAY_URL ""
#endif
// Defaults to the direct-LAN token when RELAY_TOKEN is not supplied.
#ifndef RELAY_TOKEN
#define RELAY_TOKEN STREAM_TOKEN
#endif

// 1 = landscape on the reference 320x240 ILI9341 module.
#ifndef TFT_ROTATION
#define TFT_ROTATION 1
#endif
