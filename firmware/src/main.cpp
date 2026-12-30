#include <Arduino.h>

#ifndef WEBSOCKETS_MAX_DATA_SIZE
#define WEBSOCKETS_MAX_DATA_SIZE 131072
#endif

#include <WiFi.h>
#include <WebServer.h>
#include <WebSocketsServer.h>
#include <WebSocketsClient.h>
#include <TFT_eSPI.h>
#include <ArduinoJson.h>
#include <esp_psram.h>
#include "config.h"
#include "ca_bundle.h"

namespace {
constexpr uint16_t kScreenWidth = 256;
constexpr uint16_t kScreenHeight = 192;
constexpr size_t kFrameBytes = kScreenWidth * kScreenHeight * sizeof(uint16_t);
constexpr uint16_t kWebSocketPort = 81;
constexpr uint16_t kHttpPort = 80;

WebSocketsServer directSocket(kWebSocketPort);
WebSocketsClient relaySocket;
WebServer httpServer(kHttpPort);
TFT_eSPI tft = TFT_eSPI();

uint16_t* frameBuffer = nullptr;
SemaphoreHandle_t frameMutex = nullptr;
bool frameReady = false;
enum class FrameSource : uint8_t { none, direct, relay };
FrameSource frameSource = FrameSource::none;

bool directClientPresent = false;
uint8_t activeClient = 0;
bool directAuthenticated = false;
bool relayPaired = false;
bool relayConfigured = false;
String selectedScreen = "top";
uint8_t targetFps = 15;

uint32_t receivedFrames = 0;
uint32_t droppedFrames = 0;
uint32_t drawnFrames = 0;
uint32_t statusFrames = 0;
uint32_t statusStartedAt = 0;
uint32_t lastStatusAt = 0;
uint32_t lastDrawAt = 0;
uint32_t lastWifiRetry = 0;
bool bootScreenDrawn = false;

struct RelayEndpoint {
  String host;
  String path = "/relay";
  uint16_t port = 443;
};

void sendDirectJson(uint8_t client, JsonDocument& document) {
  String output;
  serializeJson(document, output);
  directSocket.sendTXT(client, output);
}

void sendRelayJson(JsonDocument& document) {
  if (!relayPaired) return;
  String output;
  serializeJson(document, output);
  relaySocket.sendTXT(output);
}

void sendDirectError(uint8_t client, const char* message) {
  StaticJsonDocument<160> response;
  response["type"] = "error";
  response["error"] = message;
  sendDirectJson(client, response);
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

void applyConfig(JsonDocument& request) {
  const char* screen = request["screen"] | selectedScreen.c_str();
  if (strcmp(screen, "top") == 0 || strcmp(screen, "bottom") == 0) selectedScreen = screen;
  const int requestedFps = request["fps"] | targetFps;
  targetFps = constrain(requestedFps, 1, 30);
}

void sendDirectReady(uint8_t client) {
  StaticJsonDocument<256> response;
  response["type"] = "ready";
  response["device"] = "DSi Link ESP32";
  response["protocol"] = 1;
  response["width"] = kScreenWidth;
  response["height"] = kScreenHeight;
  response["format"] = "RGB565";
  sendDirectJson(client, response);
}

void sendRelayHello() {
  StaticJsonDocument<384> hello;
  hello["type"] = "hello";
  hello["relay"] = true;
  hello["role"] = "esp32";
  hello["token"] = RELAY_TOKEN;
  hello["screen"] = selectedScreen;
  hello["fps"] = targetFps;
  String output;
  serializeJson(hello, output);
  relaySocket.sendTXT(output);
}

void handleDirectText(uint8_t client, uint8_t* payload, size_t length) {
  JsonDocument request;
  DeserializationError error = deserializeJson(request, payload, length);
  if (error) {
    sendDirectError(client, "invalid JSON");
    return;
  }
  const char* type = request["type"] | "";

  if (strcmp(type, "hello") == 0) {
    const char* suppliedToken = request["token"] | "";
    if (strlen(STREAM_TOKEN) > 0 && strcmp(suppliedToken, STREAM_TOKEN) != 0) {
      directAuthenticated = false;
      sendDirectError(client, "invalid token");
      return;
    }
    directAuthenticated = true;
    applyConfig(request);
    sendDirectReady(client);
    return;
  }

  if (!directAuthenticated) {
    sendDirectError(client, "hello required");
    return;
  }

  if (strcmp(type, "config") == 0) {
    applyConfig(request);
  } else if (strcmp(type, "ping") == 0) {
    StaticJsonDocument<160> response;
    response["type"] = "pong";
    response["sentAt"] = request["sentAt"].as<double>();
    sendDirectJson(client, response);
  } else if (strcmp(type, "stop") == 0) {
    frameReady = false;
    frameSource = FrameSource::none;
  }
}

void handleRelayText(uint8_t* payload, size_t length) {
  JsonDocument request;
  DeserializationError error = deserializeJson(request, payload, length);
  if (error) {
    Serial.println("Relay sent invalid JSON");
    return;
  }
  const char* type = request["type"] | "";

  if (strcmp(type, "relayReady") == 0 || strcmp(type, "ready") == 0) {
    relayPaired = true;
    Serial.println("Paired with the Codespace relay");
    return;
  }
  if (strcmp(type, "error") == 0) {
    Serial.printf("Relay error: %s\n", request["error"] | "unknown error");
    return;
  }
  if (!relayPaired) return;

  if (strcmp(type, "config") == 0) {
    applyConfig(request);
  } else if (strcmp(type, "ping") == 0) {
    StaticJsonDocument<160> response;
    response["type"] = "pong";
    response["sentAt"] = request["sentAt"].as<double>();
    sendRelayJson(response);
  } else if (strcmp(type, "stop") == 0) {
    frameReady = false;
    frameSource = FrameSource::none;
  }
}

void storeFrame(const uint8_t* payload, size_t length, FrameSource source) {
  if (length != kFrameBytes) {
    droppedFrames++;
    return;
  }
  if (xSemaphoreTake(frameMutex, pdMS_TO_TICKS(25)) == pdTRUE) {
    memcpy(frameBuffer, payload, kFrameBytes);
    frameReady = true;
    frameSource = source;
    receivedFrames++;
    xSemaphoreGive(frameMutex);
  } else {
    droppedFrames++;
  }
}

void directSocketEvent(uint8_t client, WStype_t type, uint8_t* payload, size_t length) {
  switch (type) {
    case WStype_CONNECTED:
      if (directClientPresent && client != activeClient) {
        sendDirectError(client, "another client is connected");
        return;
      }
      directClientPresent = true;
      activeClient = client;
      directAuthenticated = false;
      if (frameSource == FrameSource::direct) {
        frameReady = false;
        frameSource = FrameSource::none;
      }
      Serial.printf("Direct browser connected: %s\n", directSocket.remoteIP(client).toString().c_str());
      break;
    case WStype_DISCONNECTED:
      if (client == activeClient) {
        directClientPresent = false;
        directAuthenticated = false;
        if (frameSource == FrameSource::direct) {
          frameReady = false;
          frameSource = FrameSource::none;
        }
        bootScreenDrawn = false;
        Serial.println("Direct browser disconnected");
      }
      break;
    case WStype_TEXT:
      handleDirectText(client, payload, length);
      break;
    case WStype_BIN:
      if (directAuthenticated && client == activeClient) storeFrame(payload, length, FrameSource::direct);
      else droppedFrames++;
      break;
    default:
      break;
  }
}

void relaySocketEvent(WStype_t type, uint8_t* payload, size_t length) {
  switch (type) {
    case WStype_CONNECTED:
      relayPaired = false;
      if (frameSource == FrameSource::relay) {
        frameReady = false;
        frameSource = FrameSource::none;
      }
      Serial.println("Secure relay socket connected; pairing");
      sendRelayHello();
      break;
    case WStype_DISCONNECTED:
      relayPaired = false;
      if (frameSource == FrameSource::relay) {
        frameReady = false;
        frameSource = FrameSource::none;
      }
      bootScreenDrawn = false;
      Serial.println("Secure relay disconnected; retrying");
      break;
    case WStype_TEXT:
      handleRelayText(payload, length);
      break;
    case WStype_BIN:
      if (relayPaired) storeFrame(payload, length, FrameSource::relay);
      else droppedFrames++;
      break;
    case WStype_ERROR:
      Serial.printf("Relay socket error: %.*s\n", static_cast<int>(length), payload);
      break;
    default:
      break;
  }
}

RelayEndpoint parseRelayEndpoint() {
  RelayEndpoint endpoint;
  String value = String(RELAY_URL);
  if (value.length() == 0 || value.startsWith("ws://") || value.startsWith("http://")) return endpoint;
  if (value.startsWith("wss://")) value.remove(0, 6);
  else if (value.startsWith("https://")) value.remove(0, 8);

  const int slash = value.indexOf('/');
  const String authority = slash >= 0 ? value.substring(0, slash) : value;
  if (slash >= 0) endpoint.path = value.substring(slash);
  const int colon = authority.lastIndexOf(':');
  if (colon >= 0) {
    endpoint.host = authority.substring(0, colon);
    const int parsedPort = authority.substring(colon + 1).toInt();
    if (parsedPort > 0 && parsedPort <= 65535) endpoint.port = parsedPort;
  } else {
    endpoint.host = authority;
  }
  if (endpoint.path.length() == 0) endpoint.path = "/relay";
  return endpoint;
}

void handleHttpStatus() {
  StaticJsonDocument<384> status;
  status["device"] = "DSi Link ESP32";
  status["ip"] = WiFi.localIP().toString();
  status["rssi"] = WiFi.RSSI();
  status["direct_connected"] = directClientPresent;
  status["direct_authenticated"] = directAuthenticated;
  status["relay_connected"] = relayPaired;
  status["screen"] = selectedScreen;
  status["received_frames"] = receivedFrames;
  status["drawn_frames"] = drawnFrames;
  status["dropped_frames"] = droppedFrames;
  String output;
  serializeJson(status, output);
  httpServer.send(200, "application/json", output);
}

void handleHttpRoot() {
  String page = "<!doctype html><html><head><meta name='viewport' content='width=device-width'><title>DSi Link</title></head><body style='font-family:sans-serif;background:#101820;color:#edf2ef;padding:30px'><h1>DSi Link is online</h1><p>ESP32 Wi-Fi receiver is ready.</p><p>Direct WebSocket: <code>ws://";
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
    Serial.printf("Wi-Fi connected. Direct receiver: http://%s/ and ws://%s:81/\n", WiFi.localIP().toString().c_str(), WiFi.localIP().toString().c_str());
  } else {
    Serial.println("Wi-Fi connection failed. Check credentials and the 2.4 GHz band; reconnect will be retried.");
  }
}

void syncClock() {
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  for (uint8_t attempt = 0; attempt < 40 && time(nullptr) < 8 * 3600 * 2; attempt++) delay(500);
  if (time(nullptr) >= 8 * 3600 * 2) {
    Serial.println("NTP clock synchronized for TLS certificate validation");
  } else {
    Serial.println("NTP clock is not ready; TLS connections may fail until time syncs");
  }
}

void configureRelay() {
#if RELAY_ENABLED
  if (relayConfigured || WiFi.status() != WL_CONNECTED) return;
  relayConfigured = true;
  RelayEndpoint endpoint = parseRelayEndpoint();
  if (endpoint.host.length() == 0 || strlen(RELAY_TOKEN) < 8) {
    Serial.println("Set RELAY_URL (wss://…) and a RELAY_TOKEN of at least 8 characters in secrets.h");
    return;
  }
  syncClock();
  relaySocket.beginSslWithBundle(endpoint.host.c_str(), endpoint.port, endpoint.path.c_str(),
                                 kRootCaBundle, kRootCaBundleSize, "");
  relaySocket.onEvent(relaySocketEvent);
  relaySocket.setReconnectInterval(5000);
  relaySocket.enableHeartbeat(15000, 5000, 3);
  Serial.printf("Outbound WSS relay configured for %s:%u%s\n", endpoint.host.c_str(), endpoint.port, endpoint.path.c_str());
#endif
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
  directSocket.begin();
  directSocket.onEvent(directSocketEvent);
  httpServer.on("/", handleHttpRoot);
  httpServer.on("/api/status", handleHttpStatus);
  httpServer.onNotFound([]() { httpServer.send(404, "text/plain", "Not found"); });
  httpServer.begin();
  configureRelay();
  statusStartedAt = millis();
  Serial.printf("Direct WebSocket listening on port %u; HTTP status on port %u\n", kWebSocketPort, kHttpPort);
}

void loop() {
  const uint32_t now = millis();
  if (WiFi.status() == WL_CONNECTED) {
    configureRelay();
    directSocket.loop();
    httpServer.handleClient();
#if RELAY_ENABLED
    if (relayConfigured) relaySocket.loop();
#endif
  } else if (now - lastWifiRetry >= 10000) {
    lastWifiRetry = now;
    WiFi.reconnect();
  }

  if (now - lastStatusAt >= 1000) {
    const float fps = statusStartedAt == 0 ? 0 : (receivedFrames - statusFrames) * 1000.0f / (now - statusStartedAt);
    if (directClientPresent && directAuthenticated) {
      StaticJsonDocument<192> status;
      status["type"] = "status";
      status["fps"] = fps;
      status["rssi"] = WiFi.RSSI();
      status["received"] = receivedFrames;
      status["dropped"] = droppedFrames;
      sendDirectJson(activeClient, status);
    }
    if (relayPaired) {
      StaticJsonDocument<192> status;
      status["type"] = "status";
      status["fps"] = fps;
      status["rssi"] = WiFi.RSSI();
      status["received"] = receivedFrames;
      status["dropped"] = droppedFrames;
      sendRelayJson(status);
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
        frameSource = FrameSource::none;
        drawnFrames++;
        lastDrawAt = now;
        bootScreenDrawn = true;
      }
      xSemaphoreGive(frameMutex);
    }
  } else if (!frameReady) {
    if (!directClientPresent && !relayPaired) bootScreenDrawn = false;
    drawBootScreen();
  }
  delay(1);
}
