#include <Wire.h>
#include <WiFi.h>
#include <WebServer.h>
#include <Adafruit_BME280.h>
#ifdef C5_PAIRED
#include "Pairing.h"
#else
#include "WifiSettings.h"
#endif

// Always-on USB prototype. The Hub assigns its own separate history ID.
WebServer server(80);
Adafruit_BME280 sensor;
bool ready = false, serving = false;
uint32_t lastAttempt = 0, lastSample = 0;
char readings[128] = {};

// Build the outdoor board with compiler.cpp.extra_flags=-DC5_OUTDOOR.
// Indoor and auxiliary feeds must omit both freeze fields.
#ifdef C5_OUTDOOR
#include <esp_timer.h>
int64_t freezeStartUs = -1;
#endif

void sample() {
  readings[0] = 0;
  if (!ready) ready = sensor.begin(0x76, &Wire);
  if (ready) {
    float c = sensor.readTemperature();
    float f = c * 1.8f + 32;
    float rh = sensor.readHumidity();
    float hpa = sensor.readPressure() / 100.0f;
    if (isfinite(f) && isfinite(rh) && isfinite(hpa) && hpa > 0) {
#ifdef C5_OUTDOOR
      const int64_t now = esp_timer_get_time();
      if (c >= 0) freezeStartUs = -1;
      else if (freezeStartUs < 0) freezeStartUs = now;
      const unsigned long minutes = freezeStartUs < 0 ? 0 : (now - freezeStartUs) / 60000000LL;
      // The C5 has no local noon clock. Leave the daily record unavailable.
      snprintf(readings, sizeof(readings), "{\"f\":%.1f,\"rh\":%.1f,\"hpa\":%.1f,\"freeze\":%lu,\"longest\":null}", f, rh, hpa, minutes);
#else
      snprintf(readings, sizeof(readings), "{\"f\":%.1f,\"rh\":%.1f,\"hpa\":%.1f}", f, rh, hpa);
#endif
      return;
    }
    ready = false;
  }
#ifdef C5_OUTDOOR
  freezeStartUs = -1;
#endif
}

void setup() {
  Serial.begin(115200);
  Wire.begin(SDA, SCL);  // XIAO ESP32-C5 D4 and D5
  server.on("/readings", HTTP_GET, [] {
    server.sendHeader("Cache-Control", "no-store");
    if (!readings[0] || millis() - lastSample > 7500)
      server.send(503, "text/plain", "BME280 unavailable");
    else server.send(200, "application/json", readings);
  });
  WiFi.persistent(false);
  // Keep the network name stable when the hub changes a sensor's role.
  static char hostname[24];
  snprintf(hostname, sizeof(hostname), "weather-c5-%06x",
           (unsigned)((ESP.getEfuseMac() >> 24) & 0xffffff));
  WiFi.setHostname(hostname);
  WiFi.mode(WIFI_STA);
  WiFi.setBandMode(WIFI_BAND_MODE_2G_ONLY);
#ifdef C5_PAIRED
  pairing::begin();
#else
  WiFi.begin(wifiName, wifiPassword);
#endif
  lastAttempt = millis();
}

void loop() {
#ifdef C5_PAIRED
  pairing::tick();
#endif
  if (millis() - lastSample >= 2000) {
    lastSample = millis();
    sample();
    if (Serial) {
#ifdef C5_PAIRED
      Serial.printf("Pairing %s, free %u, max %u\n", pairing::stage, ESP.getFreeHeap(), ESP.getMaxAllocHeap());
#endif
      if (WiFi.isConnected()) Serial.printf("C5 http://%s/readings ", WiFi.localIP().toString().c_str());
      else Serial.print("C5 connecting ");
      Serial.println(readings[0] ? readings : "BME280 unavailable");
    }
  }
  if (WiFi.isConnected()) {
    if (!serving) {
      server.begin();
      serving = true;
    }
    server.handleClient();
  } else {
    if (serving) server.stop();
    serving = false;
    if (millis() - lastAttempt >= 30000) {
      lastAttempt = millis();
#ifdef C5_PAIRED
      if (!pairing::trial && pairing::saved.ssid[0]) pairing::connectTo(pairing::saved);
#else
      WiFi.reconnect();
#endif
    }
  }
  delay(2);
}
