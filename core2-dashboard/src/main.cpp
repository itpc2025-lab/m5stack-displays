/*
 * Core2 Dashboard — M5Stack Core2
 * Persistent clock, touch-accessible screens, and optional voice announcements
 */

#include <M5Core2.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <driver/i2s.h>
#include "secrets.h"

#ifndef SERVER_PORT
#define SERVER_PORT 18790
#endif

#define STR_HELPER(x) #x
#define STR(x) STR_HELPER(x)

static const char SCREENS_URL[] = "http://" SERVER_HOST ":" STR(SERVER_PORT) "/screens";
static const char AVATAR_URL[]  = "http://" SERVER_HOST ":" STR(SERVER_PORT) "/avatar";
static const char STATUS_URL[]  = "http://" SERVER_HOST ":" STR(SERVER_PORT) "/status";
static const char AUDIO_URL[]   = "http://" SERVER_HOST ":" STR(SERVER_PORT) "/audio";

const int NUM_SLIDES = 5;
const unsigned long REFRESH_MS = 60000;
const unsigned long HOME_MS    = 30000;
const unsigned long AUDIO_CHECK_MS = 5000;

uint8_t* imgBuf[NUM_SLIDES] = {nullptr};
size_t   imgLen[NUM_SLIDES] = {0};
const size_t MAX_IMG = 60000;

int currentSlide = 0;
unsigned long lastInteraction = 0;
unsigned long lastFetch = 0;
unsigned long lastAudioCheck = 0;
unsigned long lastTouchMs = 0;       // touch debounce
unsigned long lastStatusMs = 0;      // battery report
unsigned long announceEndMs = 0;     // when the announcement ends (avatar stays 5s)
const unsigned long STATUS_MS = 60000; // report every 60s
bool dataReady = false;

// Watchdog
unsigned long lastSuccessfulFetch = 0;
const unsigned long WATCHDOG_MS = 3 * 60 * 1000; // 3 minutes without a successful fetch → reboot

// Optional announcement avatar
uint8_t* avatarBuf = nullptr;
size_t avatarLen = 0;

bool fetchAvatar() {
  HTTPClient http;
  http.begin(AVATAR_URL);
  http.setTimeout(5000);
  int code = http.GET();
  if (code == 200) {
    int len = http.getSize();
    if (len > 0 && len < MAX_IMG) {
      if (!avatarBuf) avatarBuf = (uint8_t*)ps_malloc(MAX_IMG);
      if (avatarBuf) {
        WiFiClient* stream = http.getStreamPtr();
        int rd = 0;
        unsigned long start = millis();
        while (rd < len && millis() - start < 5000) {
          int avail = stream->available();
          if (avail > 0) { stream->readBytes(avatarBuf + rd, min(avail, (int)(len - rd))); rd += min(avail, (int)(len - rd)); }
          delay(1);
        }
        if (rd >= len) { avatarLen = len; http.end(); return true; }
      }
    }
  }
  http.end();
  return false;
}

void displayAvatar() {
  if (avatarLen > 0) M5.Lcd.drawJpg(avatarBuf, avatarLen, 0, 0, 320, 240);
  else M5.Lcd.fillScreen(TFT_BLACK);
}

void displayCurrent() {
  if (imgLen[currentSlide] > 0)
    M5.Lcd.drawJpg(imgBuf[currentSlide], imgLen[currentSlide], 0, 0, 320, 240);
}

bool fetchScreens() {
  if (WiFi.status() != WL_CONNECTED) { WiFi.reconnect(); delay(2000); return false; }
  HTTPClient http;
  http.begin(SCREENS_URL);
  http.setTimeout(10000);
  int code = http.GET();
  if (code != 200) { http.end(); return false; }
  WiFiClient* stream = http.getStreamPtr();
  int totalLen = http.getSize();
  if (totalLen <= 0) { http.end(); return false; }
  uint8_t* tmp = (uint8_t*)ps_malloc(totalLen);
  if (!tmp) { http.end(); return false; }
  int rd = 0;
  unsigned long start = millis();
  while (rd < totalLen && millis() - start < 15000) {
    int avail = stream->available();
    if (avail > 0) { int n = min(avail, totalLen - rd); stream->readBytes(tmp + rd, n); rd += n; }
    delay(1);
  }
  http.end();
  if (rd < totalLen) { free(tmp); return false; }
  int offset = 0;
  for (int i = 0; i < NUM_SLIDES; i++) {
    if (offset + 4 > totalLen) break;
    uint32_t len = ((uint32_t)tmp[offset]<<24)|((uint32_t)tmp[offset+1]<<16)|((uint32_t)tmp[offset+2]<<8)|tmp[offset+3];
    offset += 4;
    if (len > MAX_IMG || offset + (int)len > totalLen) break;
    memcpy(imgBuf[i], tmp + offset, len);
    imgLen[i] = len;
    offset += len;
  }
  free(tmp);
  return true;
}

void reportStatus() {
  if (WiFi.status() != WL_CONNECTED) return;
  float batV = M5.Axp.GetBatVoltage();
  float batI = M5.Axp.GetBatCurrent();
  float batP = M5.Axp.GetBatPower();
  float temp = M5.Axp.GetTempInAXP192();
  bool charging = M5.Axp.isCharging();
  float level = M5.Axp.GetBatteryLevel();

  char json[256];
  snprintf(json, sizeof(json),
    "{\"battery\":{\"voltage\":%.2f,\"current\":%.1f,\"power\":%.1f,\"level\":%.0f,\"charging\":%s},\"temp\":%.1f}",
    batV, batI, batP, level, charging ? "true" : "false", temp);

  HTTPClient http;
  http.begin(STATUS_URL);
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(3000);
  int code = http.POST((uint8_t*)json, strlen(json));
  if (code == 200) {
    String resp = http.getString();
    // Server may return {"brightness":N} (0-255)
    int bIdx = resp.indexOf("\"brightness\":");
    if (bIdx >= 0) {
      int val = resp.substring(bIdx + 13).toInt();
      if (val >= 0 && val <= 100) {
        M5.Axp.ScreenBreath(val);
      }
    }
  }
  http.end();
}

void checkAndPlayAudio() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  http.begin(AUDIO_URL);
  http.setTimeout(5000);
  int code = http.GET();
  if (code == 200) {
    int len = http.getSize();
    if (len > 44 && len < 2000000) {
      uint8_t* wav = (uint8_t*)ps_malloc(len);
      if (wav) {
        WiFiClient* stream = http.getStreamPtr();
        int rd = 0;
        unsigned long start = millis();
        while (rd < len && millis() - start < 30000) {
          int avail = stream->available();
          if (avail > 0) { int n = min(avail, len - rd); stream->readBytes(wav + rd, n); rd += n; }
          delay(1);
        }
        if (rd >= len) {
          // 1. Avatar
          displayAvatar();
          // 2. Wait 5 seconds
          delay(5000);
          // 3. Play sound
          M5.Spk.begin();
          size_t pcmLen = len - 44;
          uint8_t* pcm = wav + 44;
          size_t off = 0;
          unsigned long audioStart = millis();
          while (off < pcmLen && millis() - audioStart < 60000) { // 60s timeout
            size_t chunk = min((size_t)4096, pcmLen - off);
            M5.Spk.PlaySound(pcm + off, chunk);
            off += chunk;
          }
          delay(300);
          // 4. Avatar stays 5 seconds after the sound
          announceEndMs = millis() + 5000;
        }
        free(wav);
      }
    }
  }
  http.end();
}

void setup() {
  M5.begin();
  M5.Lcd.setRotation(1);
  M5.Lcd.fillScreen(TFT_BLACK);
  M5.Lcd.setTextSize(2);
  M5.Lcd.setTextColor(TFT_WHITE);
  M5.Lcd.setCursor(30, 110);
  M5.Lcd.print("Connexion WiFi...");

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  int tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries < 40) { delay(500); M5.Lcd.print("."); tries++; }
  if (WiFi.status() != WL_CONNECTED) { M5.Lcd.fillScreen(TFT_RED); M5.Lcd.setCursor(20,110); M5.Lcd.print("WiFi echoue!"); delay(3000); ESP.restart(); }

  for (int i = 0; i < NUM_SLIDES; i++) {
    imgBuf[i] = (uint8_t*)ps_malloc(MAX_IMG);
    if (!imgBuf[i]) { M5.Lcd.fillScreen(TFT_RED); M5.Lcd.setCursor(20,110); M5.Lcd.print("PSRAM error!"); delay(3000); ESP.restart(); }
  }

  M5.Lcd.fillScreen(TFT_BLACK);
  M5.Lcd.setCursor(50, 110);
  M5.Lcd.print("Chargement...");

  M5.Axp.SetSpkEnable(1);
  lastSuccessfulFetch = millis(); // watchdog starts now
  fetchAvatar();

  // Initial fetch — if it fails, still enter loop() with the watchdog running
  unsigned long setupStart = millis();
  bool fetched = false;
  while (!fetched && millis() - setupStart < WATCHDOG_MS) {
    fetched = fetchScreens();
    if (!fetched) delay(5000);
  }
  if (fetched) { dataReady = true; lastSuccessfulFetch = millis(); displayCurrent(); }
  lastInteraction = millis();
  lastFetch = millis();
}

void loop() {
  M5.update();

  bool inAnnounce = (announceEndMs > 0 && millis() < announceEndMs);

  // End of announcement → back to the clock
  if (announceEndMs > 0 && millis() >= announceEndMs) {
    announceEndMs = 0;
    currentSlide = 0;
    if (dataReady) displayCurrent();
  }

  // Touch navigation (500ms debounce, disabled during announcements)
  if (!inAnnounce && millis() - lastTouchMs > 500) {
    bool changed = false;

    if (M5.BtnA.wasPressed()) { currentSlide = (currentSlide + NUM_SLIDES - 1) % NUM_SLIDES; changed = true; }
    if (M5.BtnB.wasPressed()) { currentSlide = 0; changed = true; }
    if (M5.BtnC.wasPressed()) { currentSlide = (currentSlide + 1) % NUM_SLIDES; changed = true; }

    // Touch only in the button zone (y >= 220)
    if (M5.Touch.ispressed()) {
      auto t = M5.Touch.getPressPoint();
      if (t.y >= 220) {
        if (t.x < 107) { currentSlide = (currentSlide + NUM_SLIDES - 1) % NUM_SLIDES; changed = true; }
        else if (t.x > 213) { currentSlide = (currentSlide + 1) % NUM_SLIDES; changed = true; }
        else { currentSlide = 0; changed = true; }
      }
    }

    if (changed) {
      lastTouchMs = millis();
      lastInteraction = millis();
      if (dataReady) displayCurrent();
    }
  }

  // Return to the clock after inactivity
  if (!inAnnounce && currentSlide != 0 && millis() - lastInteraction >= HOME_MS) {
    currentSlide = 0;
    if (dataReady) displayCurrent();
  }

  // Poll audio
  if (!inAnnounce && millis() - lastAudioCheck >= AUDIO_CHECK_MS) {
    checkAndPlayAudio();
    lastAudioCheck = millis();
  }

  // Battery report
  if (millis() - lastStatusMs >= STATUS_MS) {
    reportStatus();
    lastStatusMs = millis();
  }

  // Refresh images (silent, no redraw except on the clock)
  if (millis() - lastFetch >= REFRESH_MS) {
    if (fetchScreens()) {
      dataReady = true;
      lastSuccessfulFetch = millis();
    }
    lastFetch = millis();
    // Redraw only if on the clock and not announcing
    if (!inAnnounce && currentSlide == 0 && dataReady) displayCurrent();
  }

  // Watchdog: reboot if no successful fetch for 3 minutes
  if (lastSuccessfulFetch > 0 && millis() - lastSuccessfulFetch > WATCHDOG_MS) {
    M5.Lcd.fillScreen(TFT_BLACK);
    M5.Lcd.setTextColor(TFT_ORANGE);
    M5.Lcd.setCursor(30, 100);
    M5.Lcd.print("Watchdog: redemarrage...");
    delay(3000);
    ESP.restart();
  }

  delay(50);
}
