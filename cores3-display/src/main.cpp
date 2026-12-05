#include <M5Unified.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include "secrets.h"

#ifndef SERVER_PORT
#define SERVER_PORT 18793
#endif

#define STR_HELPER(x) #x
#define STR(x) STR_HELPER(x)

static const char SERVER_URL[] = "http://" SERVER_HOST ":" STR(SERVER_PORT);

unsigned long lastSwitch = 0;
const unsigned long SWITCH_INTERVAL = 10000; // 10 seconds
int currentScreen = 0; // 0 = clock, 1 = trains

void fetchAndDisplay(const char* endpoint);

void setup() {
  auto cfg = M5.config();
  M5.begin(cfg);

  M5.Display.setRotation(1);
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setTextColor(TFT_WHITE);
  M5.Display.setTextSize(2);
  M5.Display.setCursor(80, 110);
  M5.Display.println("Connexion WiFi...");

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
  }

  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setCursor(100, 110);
  M5.Display.println("Connecte!");
  delay(1000);

  fetchAndDisplay("/cores3/horloge");
  lastSwitch = millis();
}

void fetchAndDisplay(const char* endpoint) {
  HTTPClient http;
  String url = String(SERVER_URL) + endpoint;

  http.begin(url);
  http.setTimeout(10000);
  int httpCode = http.GET();

  if (httpCode == 200) {
    int len = http.getSize();

    // JPEG buffer (typically 5-15KB for 320x240)
    uint8_t* jpegBuf = (uint8_t*)malloc(len);

    if (jpegBuf != nullptr) {
      WiFiClient* stream = http.getStreamPtr();

      int bytesRead = 0;
      while (http.connected() && bytesRead < len) {
        size_t available = stream->available();
        if (available) {
          int toRead = min((int)available, len - bytesRead);
          int read = stream->readBytes(jpegBuf + bytesRead, toRead);
          bytesRead += read;
        }
        delay(1);
      }

      if (bytesRead == len) {
        M5.Display.drawJpg(jpegBuf, len);
      } else {
        M5.Display.fillScreen(TFT_BLACK);
        M5.Display.setCursor(30, 110);
        M5.Display.setTextColor(TFT_RED);
        M5.Display.setTextSize(2);
        M5.Display.printf("Read %d/%d bytes", bytesRead, len);
      }

      free(jpegBuf);
    } else {
      M5.Display.fillScreen(TFT_BLACK);
      M5.Display.setCursor(50, 110);
      M5.Display.setTextColor(TFT_RED);
      M5.Display.setTextSize(2);
      M5.Display.println("malloc FAIL");
      M5.Display.setCursor(50, 140);
      M5.Display.printf("Need: %d bytes", len);
    }
  } else {
    M5.Display.fillScreen(TFT_BLACK);
    M5.Display.setCursor(50, 110);
    M5.Display.setTextColor(TFT_RED);
    M5.Display.setTextSize(2);
    M5.Display.printf("HTTP: %d", httpCode);
  }

  M5.Display.setTextColor(TFT_WHITE);
  http.end();
}

void loop() {
  M5.update();

  unsigned long now = millis();

  if (now - lastSwitch >= SWITCH_INTERVAL) {
    lastSwitch = now;

    if (currentScreen == 0) {
      fetchAndDisplay("/cores3/trains");
      currentScreen = 1;
    } else {
      fetchAndDisplay("/cores3/horloge");
      currentScreen = 0;
    }
  }

  delay(100);
}
