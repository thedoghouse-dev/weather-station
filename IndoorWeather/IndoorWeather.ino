#include <Wire.h>
#include <WiFi.h>
#include <WebServer.h>
#include <Adafruit_BME280.h>
#include <Adafruit_SSD1306.h>
#if __has_include("WifiSettings.h")
#include "WifiSettings.h"
#else
const char *wifiName = "", *wifiPassword = "";
#endif

// Both devices share SDA (D21) and SCL (D22). SDO is grounded.
constexpr uint8_t sensorAddress = 0x76;
Adafruit_BME280 sensor;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
WebServer server(80);
bool sensorReady = false, displayReady = false, serving = false;
unsigned long lastSample = 0, lastAttempt = 0;
String readings;

const char page[] PROGMEM = R"HTML(<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Indoor Weather</title>
<style>
body{background:#092922;color:#fff4db;font:18px system-ui;margin:10vh auto;width:min(90%,440px)}
h1{font:600 1em system-ui;text-transform:uppercase;letter-spacing:.16em;color:#efc277}
strong{font:4em Georgia}p{display:flex;justify-content:space-between;border-top:1px solid #45675b;padding-top:1em}
small{color:#c5dcd0}
</style>
<h1>Indoor weather</h1><strong id="temp">—</strong>
<p>Humidity <b id="rh">—</b></p><p>Station pressure <b id="pressure">—</b></p>
<small id="status">Waiting for readings…</small>
<script>
const show=(id,v)=>document.getElementById(id).textContent=v;
async function refresh(){
  try{
    const res=await fetch('/readings',{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(!res.ok) throw Error();
    const data=await res.json();
    show('temp',data.f.toFixed(1)+' °F');
    show('rh',data.rh.toFixed(1)+'%');
    show('pressure',data.hpa.toFixed(1)+' hPa');
    show('status','Updated '+new Date().toLocaleTimeString());
  }catch{
    for(const id of ['temp','rh','pressure'])show(id,'—');
    show('status','Waiting for station…');
  }
  setTimeout(refresh,2500);
}
refresh();
</script>)HTML";

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  for (uint8_t address : {0x3C, 0x3D}) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      displayReady = display.begin(SSD1306_SWITCHCAPVCC, address, false, false);
      break;
    }
  }
  if (displayReady) {
    display.clearDisplay();
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println("Indoor weather");
    display.println("Starting...");
    display.display();
  } else Serial.println("OLED missing. Check J6-J9.");

  server.on("/", [](){ server.send_P(200, "text/html; charset=utf-8", page); });
  server.on("/readings", [](){
    server.sendHeader("Cache-Control", "no-store");
    if (readings.isEmpty() || millis() - lastSample > 7500)
      server.send(503, "text/plain", "Waiting for BME280");
    else server.send(200, "application/json", readings);
  });
  if (strlen(wifiName)) {
    WiFi.mode(WIFI_STA);
    WiFi.begin(wifiName, wifiPassword);
  }
}

void sampleIndoor() {
  Wire.beginTransmission(sensorAddress);
  if (Wire.endTransmission() != 0) sensorReady = false;
  else if (!sensorReady) sensorReady = sensor.begin(sensorAddress, &Wire);

  float f = sensorReady ? sensor.readTemperature() * 1.8f + 32 : NAN;
  float rh = sensorReady ? sensor.readHumidity() : NAN;
  float hpa = sensorReady ? sensor.readPressure() / 100.0f : NAN;
  if (!isfinite(f) || !isfinite(rh) || !isfinite(hpa) || hpa <= 0) {
    sensorReady = false;
    readings = "";
    Serial.println("BME280 unavailable at 0x76. Retrying...");
  } else {
    char data[96];
    snprintf(data, sizeof(data), "{\"f\":%.1f,\"rh\":%.1f,\"hpa\":%.1f}", f, rh, hpa);
    readings = data;
    Serial.println(readings);
  }
  if (!displayReady) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print("INDOOR");
  if (sensorReady) {
    display.setCursor(0, 12);
    display.setTextSize(2);
    display.printf("%.1f F", f);
    display.setTextSize(1);
    display.setCursor(0, 33);
    display.printf("%.1f%% RH", rh);
    display.setCursor(60, 33);
    display.printf("%.1f hPa", hpa);
  } else {
    display.setCursor(0, 15);
    display.println("Check BME280 at 0x76");
    display.println("SDA D21 / SCL D22");
  }
  display.drawFastHLine(0, 46, 128, SSD1306_WHITE);
  display.setCursor(0, 53);
  if (serving) display.print(WiFi.localIP());
  else display.print(strlen(wifiName) ? "Wi-Fi connecting..." : "Local display only");
  display.display();
}

void loop() {
  if (WiFi.status() == WL_CONNECTED) {
    if (!serving) {
      server.begin();
      serving = true;
      Serial.printf("Indoor weather: http://%s/\n", WiFi.localIP().toString().c_str());
    }
    server.handleClient();
  } else {
    if (serving) server.stop();
    serving = false;
    if (strlen(wifiName) && millis() - lastAttempt >= 30000) {
      lastAttempt = millis();
      WiFi.reconnect();
    }
  }
  if (millis() - lastSample >= 2500) {
    lastSample = millis();
    sampleIndoor();
  }
  delay(2);
}
