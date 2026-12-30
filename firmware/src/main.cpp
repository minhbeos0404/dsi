#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <WebSocketsServer.h>
#include <TFT_eSPI.h>
#include <ArduinoJson.h>
#include <esp_psram.h>
#include "config.h"

namespace {
constexpr uint16_t kScreenWidth = 256;
constexpr uint16_t kScreenHeight = 192;
constexpr size_t kFrameBytes = kScreenWidth * kScreenHeight * sizeof(uint16_t);
constexpr uint16_t kWebSocketPort = 81;
constexpr uint16_t kHttpPort = 80;

WebSocketsServer webSocket(kWebSocketPort);
WebServer httpServer(kHttpPort);
TFT_eSPI tft = TFT_eSPI();

uint16_t* frameBuffer = nullptr;
SemaphoreHandle_t frameMutex = nullptr;
bool frameReady = false;
bool hasClient = false;
bool authenticated = false;
uint8_t activeClient = 0;
String selectedScreen = "top";
uint8_t targetFps = 15;

uint32_t receivedFrames = 0;
uint32_t droppedFrames = 0;
uint32_t drawnFrames = 0;
uint32_t statusFrames = 0;
uint32_t statusStartedAt = 0;
uint32_t lastStatusAt = 0;
uint32_t lastDrawAt = 0;
bool bootScreenDrawn = false;

void sendJson(uint8_t client, JsonDocument& document) {
  String output;
  serializeJson(document, output);
  webSocket.sendTXT(client, output);
}

void sendError(uint8_t client, const char* message) {
  StaticJsonDocument<160> response;
  response["type"] = "error";
  response["error"] = message;
  sendJson(client, response);
}

void drawBootScreen() {
  if (bootScreenDrawn) return;
  bootScreenDrawn = true;
  tft.fillScreen(TFT_BLACK);
  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.setTextDatum(MC_DATUM);
  tft.drawString("DSi LINK", tft.width() / 2, tft.height() / 2 - 18, 2);
  tft.setTextColor(TFT_DARKGREY, TFT_BLACK);
  tft.drawString("waiting for browser", tft.width() / 2, tft.height() / 2 + 10, 2);
}

void handleText(uint8_t client, uint8_t* payload, size_t length) {
  JsonDocument request;
  DeserializationError error = deserializeJson(request, payload, length);
  if (error) {
    sendError(client, "invalid JSON");
    return;
  }
  const char* type = request["type"] | "";

  if (strcmp(type, "hello") == 0) {
    const char* suppliedToken = request["token"] | "";
    if (strlen(STREAM_TOKEN) > 0 && strcmp(suppliedToken, STREAM_TOKEN) != 0) {
      authenticated = false;
      sendError(client, "invalid token");
      return;
    }
    authenticated = true;
    selectedScreen = request["screen"] | "top";
    if (selectedScreen != "top" && selectedScreen != "bottom") selectedScreen = "top";
    const int requestedFps = request["fps"] | 15;
    targetFps = constrain(requestedFps, 1, 30);

    StaticJsonDocument<192> response;
    response["type"] = "ready";
    response["device"] = "DSi Link ESP32";
    response["protocol"] = 1;
    response["width"] = kScreenWidth;
    response["height"] = kScreenHeight;
    response["format"] = "RGB565";
    sendJson(client, response);
    return;
  }

  if (!authenticated) {
    sendError(client, "hello required");
    return;
  }

  if (strcmp(type, "config") == 0) {
    String screen = request["screen"] | selectedScreen;
    if (screen == "top" || screen == "bottom") selectedScreen = screen;
    const int configuredFps = request["fps"] | targetFps;
    targetFps = constrain(configuredFps, 1, 30);
  } else if (strcmp(type, "ping") == 0) {
    StaticJsonDocument<160> response;
    response["type"] = "pong";
    response["sentAt"] = request["sentAt"].as<double>();
    sendJson(client, response);
  } else if (strcmp(type, "stop") == 0) {
    frameReady = false;
  }
}

void webSocketEvent(uint8_t client, WStype_t type, uint8_t* payload, size_t length) {
  switch (type) {
    case WStype_CONNECTED: {
      if (hasClient && client != activeClient) {
        sendError(client, "another client is connected");
        return;
      }
      hasClient = true;
      activeClient = client;
      authenticated = false;
      frameReady = false;
      Serial.printf("Browser connected: %s\n", webSocket.remoteIP(client).toString().c_str());
      break;
    }
    case WStype_DISCONNECTED:
      if (client == activeClient) {
        hasClient = false;
        authenticated = false;
        frameReady = false;
        Serial.println("Browser disconnected");
      }
      break;
    case WStype_TEXT:
      handleText(client, payload, length);
      break;
    case WStype_BIN:
      if (!authenticated || client != activeClient || length != kFrameBytes) {
        droppedFrames++;
        break;
      }
      if (xSemaphoreTake(frameMutex, pdMS_TO_TICKS(25)) == pdTRUE) {
        memcpy(frameBuffer, payload, kFrameBytes);
        frameReady = true;
        receivedFrames++;
        xSemaphoreGive(frameMutex);
      } else {
        droppedFrames++;
      }
      break;
    default:
      break;
  }
}

void handleHttpStatus() {
  StaticJsonDocument<256> status;
  status["device"] = "DSi Link ESP32";
  status["ip"] = WiFi.localIP().toString();
  status["rssi"] = WiFi.RSSI();
  status["websocket_port"] = kWebSocketPort;
  status["connected"] = hasClient;
  status["authenticated"] = authenticated;
  status["screen"] = selectedScreen;
  status["received_frames"] = receivedFrames;
  status["drawn_frames"] = drawnFrames;
  status["dropped_frames"] = droppedFrames;
  String output;
  serializeJson(status, output);
  httpServer.send(200, "application/json", output);
}

void handleHttpRoot() {
  String page = "<!doctype html><html><head><meta name='viewport' content='width=device-width'><title>DSi Link</title></head><body style='font-family:sans-serif;background:#101820;color:#edf2ef;padding:30px'><h1>DSi Link is online</h1><p>ESP32 Wi-Fi receiver is ready.</p><p>WebSocket: <code>ws://";
  page += WiFi.localIP().toString();
  page += ":81</code></p><p><a style='color:#c9f27b' href='/api/status'>Device status JSON</a></p></body></html>";
  httpServer.send(200, "text/html", page);
}

void connectWiFi() {
  if (strlen(WIFI_SSID) == 0) {
    Serial.println("Set WIFI_SSID and WIFI_PASSWORD in include/secrets.h");
    return;
  }
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("Connecting to %s", WIFI_SSID);
  for (uint8_t attempt = 0; attempt < 40 && WiFi.status() != WL_CONNECTED; attempt++) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("Wi-Fi connected. Open http://%s/ or ws://%s:81/\n", WiFi.localIP().toString().c_str(), WiFi.localIP().toString().c_str());
  } else {
    Serial.println("Wi-Fi connection failed. Check credentials and 2.4 GHz band.");
  }
}
}  // namespace

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\nDSi Link ESP32 receiver starting");

  frameMutex = xSemaphoreCreateMutex();
  if (!frameMutex) {
    Serial.println("Could not create frame mutex");
    while (true) delay(1000);
  }
  if (psramFound()) {
    frameBuffer = static_cast<uint16_t*>(ps_malloc(kFrameBytes));
    Serial.println("Frame buffer allocated in PSRAM");
  } else {
    frameBuffer = static_cast<uint16_t*>(malloc(kFrameBytes));
    Serial.println("Frame buffer allocated in internal RAM");
  }
  if (!frameBuffer) {
    Serial.println("Could not allocate 98,304 byte frame buffer");
    while (true) delay(1000);
  }
  memset(frameBuffer, 0, kFrameBytes);

  tft.init();
  tft.setRotation(TFT_ROTATION);
  tft.fillScreen(TFT_BLACK);
  tft.setBrightness(180);

  connectWiFi();
  webSocket.begin();
  webSocket.onEvent(webSocketEvent);
  httpServer.on("/", handleHttpRoot);
  httpServer.on("/api/status", handleHttpStatus);
  httpServer.onNotFound([]() { httpServer.send(404, "text/plain", "Not found"); });
  httpServer.begin();
  statusStartedAt = millis();
  Serial.printf("WebSocket listening on port %u; HTTP status on port %u\n", kWebSocketPort, kHttpPort);
}

void loop() {
  if (WiFi.status() == WL_CONNECTED) {
    webSocket.loop();
    httpServer.handleClient();
  }

  const uint32_t now = millis();
  if (now - lastStatusAt >= 1000) {
    const float fps = statusStartedAt == 0 ? 0 : (receivedFrames - statusFrames) * 1000.0f / (now - statusStartedAt);
    if (hasClient && authenticated) {
      StaticJsonDocument<192> status;
      status["type"] = "status";
      status["fps"] = fps;
      status["rssi"] = WiFi.RSSI();
      status["received"] = receivedFrames;
      status["dropped"] = droppedFrames;
      sendJson(activeClient, status);
    }
    statusFrames = receivedFrames;
    statusStartedAt = now;
    lastStatusAt = now;
  }

  const uint32_t frameInterval = 1000UL / (targetFps ? targetFps : 1);
  if (frameReady && now - lastDrawAt >= frameInterval) {
    if (xSemaphoreTake(frameMutex, pdMS_TO_TICKS(25)) == pdTRUE) {
      if (frameReady) {
        // The browser sends little-endian RGB565, one complete 256x192 screen.
        tft.fillScreen(TFT_BLACK);
        tft.pushImage((tft.width() - kScreenWidth) / 2, (tft.height() - kScreenHeight) / 2,
                      kScreenWidth, kScreenHeight, frameBuffer);
        frameReady = false;
        drawnFrames++;
        lastDrawAt = now;
        bootScreenDrawn = true;
      }
      xSemaphoreGive(frameMutex);
    }
  } else if (!frameReady) {
    drawBootScreen();
  }
  delay(1);
}
