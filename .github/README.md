# Weather Station

Open **☰ → About → Changelog** in either view to read installed release notes. A green dot means an update is available. Open **About** to preview **What’s new** before installing. The notes are stored in [the dashboard HTML](../MountainLodge/public/index.html) so they work offline. Add the newest release at the top of the list before pushing installable dashboard changes to main. Documentation-only pushes need no entry.

Two ESP32 stations measure indoor and outdoor temperature, humidity and pressure. A Node.js server polls them over local Wi-Fi every 15 seconds, records readings about once a minute and keeps 30 days of history. The dashboard includes Mountain Lodge and Vintage Instrument themes, indoor and outdoor comparisons, and freeze tracking.

See the [quick start](../README.md) and [project handoff](../PROJECT_CONTEXT.md) for wiring, operation and release instructions.

## Set up the sensors

1. Open [IndoorWeather](../IndoorWeather/IndoorWeather.ino) and [RoomComfort](../RoomComfort/RoomComfort.ino) in Arduino IDE for the indoor and outdoor boards, respectively.
2. Install ESP32 support by Espressif Systems, the Adafruit BME280 and SSD1306 libraries, and their dependencies. Both devices share I²C on GPIO 21 (SDA) and GPIO 22 (SCL). The BME280 address is 0x76.
3. Create a private file named `WifiSettings.h` beside each sketch. Both files are ignored by Git.

```cpp
#pragma once
const char *wifiName = "YOUR_WIFI_NAME";
const char *wifiPassword = "YOUR_WIFI_PASSWORD";
```

4. Upload each sketch to its own ESP32 Dev Module. Record the IP addresses shown on the displays and reserve them on your router.

## Run the dashboard

With Node.js 22 or newer, run the following from the repository root in PowerShell. Replace the example addresses with those of your sensors.

```powershell
$env:INDOOR_HOST = "10.0.0.12"
$env:OUTDOOR_HOST = "10.0.0.7"
node MountainLodge/server.mjs --open
```

Open [the local dashboard](http://127.0.0.1:8732/). See the [deployment and dashboard guide](../MountainLodge/README.md) for Docker, Tailscale, and history storage. The dashboard has no login. Keep it on a trusted network.
