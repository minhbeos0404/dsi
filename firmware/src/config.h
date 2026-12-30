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

// 1 = landscape on the reference 320x240 ILI9341 module.
#ifndef TFT_ROTATION
#define TFT_ROTATION 1
#endif
