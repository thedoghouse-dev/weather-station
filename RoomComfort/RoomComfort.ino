#include <Wire.h>
#include <WiFi.h>
#include <WebServer.h>
#include "WifiSettings.h"
#include <esp_timer.h>
#include <time.h>
#include <Preferences.h>
#include <Adafruit_BME280.h>
#include <Adafruit_SSD1306.h>
#include <math.h>

constexpr uint8_t sensorAddress = 0x76;  // SDO wired to ground
constexpr int sdaPin = 21;
constexpr int sclPin = 22;
constexpr unsigned long sampleIntervalMs = 2500;

Adafruit_BME280 sensor;
bool sensorReady = false;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
bool displayReady = false;
WebServer server(80);
String wifiStatus = "Wi-Fi connecting...";
String readings;
unsigned long lastSample = 0;
unsigned long lastAttempt = 0;
bool serving = false;

// Count only uninterrupted observations below 32 F, independent of Wi-Fi.
int64_t freezeStartUs = -1;
unsigned long freezeMinutes(float celsius, int64_t nowUs) {
  if (celsius >= 0) {
    freezeStartUs = -1;
    return 0;
  }
  if (freezeStartUs < 0) freezeStartUs = nowUs;
  return (nowUs - freezeStartUs) / 60000000LL;
}

// A Mountain Time day starts at noon so one night spans midnight.
Preferences records;
bool storageReady = false;
uint64_t savedRecord = 0;
time_t windowStart = 0;
unsigned long longest = 0;

void updateLongest(time_t now, unsigned long current) {
  if (now < 1700000000) return;
  struct tm local;
  localtime_r(&now, &local);
  if (local.tm_hour < 12) --local.tm_mday;
  local.tm_hour = 12;
  local.tm_min = local.tm_sec = 0;
  local.tm_isdst = -1;  // Recalculate DST at noon, including clock-change nights.
  const time_t noon = mktime(&local);
  if (noon < 0 || noon > now) return;
  if (noon != windowStart) {
    windowStart = noon;
    longest = (savedRecord >> 16) == uint64_t(noon) ? savedRecord & 0xffff : 0;
  }
  // A continuous freeze may have begun before this window.
  const unsigned long elapsed = (now - noon) / 60;
  const unsigned long candidate = current < elapsed ? current : elapsed;
  if (candidate > longest) longest = candidate;
  // Store the window and peak together, only when a new whole minute is reached.
  const uint64_t packed = (uint64_t(noon) << 16) | longest;
  if (storageReady && longest && packed != savedRecord) {
    if (records.putULong64("peak", packed) == sizeof(packed)) savedRecord = packed;
    else Serial.println("Could not save freeze record");
  }
}

const char dashboard[] PROGMEM = R"HTML(<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Room Comfort</title>
<style>
  body { margin:0; background:#102c32; color:#f0faf6; font:1rem system-ui,sans-serif }
  main { max-width:30rem; margin:8vh auto; padding:0 1.5rem }
  h1 { font-size:1.4rem; font-weight:500 }
  #temperature { font-size:clamp(3rem,16vw,6rem); letter-spacing:-.055em; margin:2rem 0 }
  dl div { display:flex; justify-content:space-between; gap:1rem; flex-wrap:wrap;
           padding:1.2rem 0; border-top:1px solid #446165 }
  dd { margin:0; font-weight:600 }
  #status { color:#a1ead2; font-size:.9rem }
</style>
<main>
  <h1>Room Comfort</h1>
  <p id="temperature">—</p>
  <dl>
    <div><dt>Relative humidity</dt><dd id="humidity">—</dd></div>
    <div><dt>Air pressure</dt><dd id="pressure">—</dd></div>
    <div><dt>Time below 32 °F</dt><dd id="freeze">—</dd></div>
    <div><dt>Longest freeze since noon</dt><dd id="longest">—</dd></div>
  </dl>
  <p id="status">Getting readings…</p>
</main>
<script>
  const field = id => document.getElementById(id);
  async function refresh() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch('/readings', {cache:'no-store', signal:controller.signal});
      if (!response.ok) throw new Error('Readings unavailable');
      const data = await response.json();
      field('temperature').textContent = data.f.toFixed(1) + ' °F';
      field('humidity').textContent = data.rh.toFixed(0) + '%';
      field('pressure').textContent = data.hpa.toFixed(1) + ' hPa';
      const duration = m => Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
      field('freeze').textContent = duration(data.freeze);
      field('longest').textContent = data.longest === null ? 'Waiting for clock' : duration(data.longest);
      field('status').textContent = 'Updated ' + new Date().toLocaleTimeString();
    } catch {
      for (const id of ['temperature','humidity','pressure','freeze','longest']) field(id).textContent = '—';
      field('status').textContent = 'Readings unavailable. Retrying…';
    } finally {
      clearTimeout(timer);
      setTimeout(refresh, 2500);
    }
  }
  refresh();
</script>
</html>)HTML";

void setup() {
  Serial.begin(115200);
  Wire.begin(sdaPin, sclPin);
  server.on("/", HTTP_GET, []() {
    server.send_P(200, "text/html; charset=utf-8", dashboard);
  });
  server.on("/readings", HTTP_GET, []() {
    server.sendHeader("Cache-Control", "no-store");
    if (readings.isEmpty() || millis() - lastSample > 3 * sampleIntervalMs) {
      server.send(503, "text/plain", "Waiting for sensor");
      return;
    }
    server.send(200, "application/json", readings);
  });
  WiFi.mode(WIFI_STA);
  WiFi.begin(wifiName, wifiPassword);
  configTzTime("MST7MDT,M3.2.0/2,M11.1.0/2", "pool.ntp.org", "time.google.com");
  storageReady = records.begin("freeze", false);
  if (storageReady) savedRecord = records.getULong64("peak", 0);
  else Serial.println("Freeze record storage unavailable");
  lastAttempt = millis();
  constexpr uint8_t displayAddresses[] = {0x3C, 0x3D};
  for (const uint8_t address : displayAddresses) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      displayReady = display.begin(SSD1306_SWITCHCAPVCC, address, false, false);
      break;
    }
  }

  if (displayReady) {
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.print(F("Outdoor weather"));
    display.setCursor(0, 19);
    display.print(F("Waiting for sensor"));
    display.display();
  }
}

void loop() {
  if (WiFi.status() == WL_CONNECTED) {
    if (!serving) {
      server.begin();
      serving = true;
    }
    server.handleClient();
  } else {
    if (serving) {
      server.stop();
      serving = false;
      wifiStatus = "Wi-Fi connecting...";
    }
    if (millis() - lastAttempt >= 30000) {
      lastAttempt = millis();
      wifiStatus = "Check Wi-Fi settings";
      WiFi.reconnect();
    }
  }
  delay(2);
  if (millis() - lastSample < sampleIntervalMs) return;
  lastSample = millis();
  if (serving) {
    wifiStatus = WiFi.localIP().toString();
    Serial.printf("Open http://%s/\n", wifiStatus.c_str());
  }
  sampleSensor();
}

void sampleSensor() {
  Wire.beginTransmission(sensorAddress);
  if (Wire.endTransmission() != 0) {
    sensorReady = false;
    showError("No sensor at 0x76", "Check SDO, SDA, SCL");
    return;
  }
  if (!sensorReady) {
    sensorReady = sensor.begin(sensorAddress, &Wire);
    if (!sensorReady) {
      Serial.printf("Sensor ID 0x%02X, expected 0x60\n", (unsigned)sensor.sensorID());
      showError("BME280 init failed", "Check sensor model");
      return;
    }
  }
  const float temperatureC = sensor.readTemperature();
  const float humidity = sensor.readHumidity();
  const float pressureHpa = sensor.readPressure() / 100.0f;

  if (!isfinite(temperatureC) || !isfinite(humidity) || !isfinite(pressureHpa) || pressureHpa <= 0) {
    sensorReady = false;
    showError("BME280 read failed", "Retrying...");
    return;
  }

  const float temperatureF = temperatureC * 1.8f + 32.0f;
  const unsigned long minutesFrozen = freezeMinutes(temperatureC, esp_timer_get_time());
  updateLongest(time(nullptr), minutesFrozen);
  char peak[16] = "null";
  if (windowStart) snprintf(peak, sizeof(peak), "%lu", longest);
  char json[128];
  snprintf(json, sizeof(json), "{\"f\":%.1f,\"rh\":%.0f,\"hpa\":%.1f,\"freeze\":%lu,\"longest\":%s}",
           temperatureF, humidity, pressureHpa, minutesFrozen, peak);
  readings = json;
  Serial.printf("%.1f F (%.1f C) | %.0f%% relative humidity | %.1f hPa\n",
                temperatureF, temperatureC, humidity, pressureHpa);

  if (displayReady) {
    display.clearDisplay();
    display.setTextSize(1);
    display.setCursor(0, 0);
    display.print(wifiStatus);
    display.setTextSize(2);
    display.setCursor(0, 10);
    display.print(temperatureF, 1);
    display.print(F(" F"));
    display.setTextSize(1);
    display.setCursor(0, 29);
    display.print(humidity, 0);
    display.print(F("% RH"));
    display.setCursor(56, 29);
    display.print(pressureHpa, 1);
    display.print(F(" hPa"));
    display.setCursor(0, 41);
    display.print(F("Freeze: "));
    display.printf("%luh %02lum", minutesFrozen / 60, minutesFrozen % 60);
    display.setCursor(0, 53);
    if (windowStart) display.printf("Longest: %luh %02lum", longest / 60, longest % 60);
    else display.print(F("Longest: syncing"));
    display.display();
  }
}

void showError(const char *message, const char *hint) {
  freezeStartUs = -1;
  readings = "";
  Serial.printf("%s. %s\n", message, hint);
  if (displayReady) {
    display.clearDisplay();
    display.setTextSize(1);
    display.setCursor(0, 0);
    display.println(message);
    display.println(hint);
    display.println(wifiStatus);
    display.display();
  }
}
