# Weather Station project handoff

Read [the quick start](README.md) first. If PROJECT_LOCAL.md exists in this folder, read it for private installation details and user preferences. Keep it out of Git.

## Start here in a new conversation

- Confirm the checkout with `Get-Location` and `git rev-parse --show-toplevel`. Check the installed version under **☰ → About** before preparing a release.
- The Git repository is [thedoghouse-dev/weather-station](https://github.com/thedoghouse-dev/weather-station), branch `main`.
- Preserve the station’s history. Limit weather work to its own services. Avoid host restarts and changes to unrelated containers.
- Keep private settings out of chat, screenshots and commits. Both sketches use ignored `WifiSettings.h` files. An old outdoor `AdafruitSettings.h` may remain locally. The current station has no Adafruit IO dependency.

## What runs where

These are the example addresses from the included configuration. Adapt them to your network.

| Component | Address | Role |
| --- | --- | --- |
| Outdoor ESP32 | [10.0.0.7/readings](http://10.0.0.7/readings) | [RoomComfort](RoomComfort/RoomComfort.ino) reports weather and freeze minutes |
| Indoor ESP32 | [10.0.0.12/readings](http://10.0.0.12/readings) | [IndoorWeather](IndoorWeather/IndoorWeather.ino) reports weather |
| Ubuntu home server | [10.0.0.11:8732](http://10.0.0.11:8732/) | Always-on Node.js dashboard and history collector in Docker |
| Remote access | [Tailscale MagicDNS](http://weather-station/) | Connect to the same private network before opening the dashboard |
| Windows development copy | [127.0.0.1:8732](http://127.0.0.1:8732/) | Optional local testing with separate logs |

The hub polls both ESP32 HTTP endpoints every 15 seconds and records roughly one sample per minute per device. The boards provide `f` (°F), `rh` (%) and `hpa` (local station pressure). Outdoor readings add `freeze` and `longest` in minutes. If a sensor goes missing, compare its OLED IP with the configured host. Keep router reservations consistent.

The station serves the home network and a private Tailscale proxy. It has no login. By the owner’s choice, anyone who can open it can confirm an update. Keep access limited to trusted users. No public router port forwarding is required.

## Hardware and wiring

Both current units are full-size **ESP32 Dev Module** boards with a BME280 and a 128×64 SSD1306 I²C OLED. The DHT11 was retired. Disconnect USB and any battery supply before changing wires. Follow the printed module labels because pin order can vary.

| Connection | Destination on the working breadboard |
| --- | --- |
| ESP32 3V3 and GND | Red + and black − rails respectively |
| BME280 VCC and CSB | Red + rail (3.3 V) |
| BME280 GND and SDO | Black − rail, selecting address `0x76` |
| SDA | ESP32 D21 → F6, BME280 SDA → G6, OLED SDA → J6 |
| SCL | ESP32 D22 → F7, BME280 SCL → G7, OLED SCL → J7 |
| OLED VCC | J8, jumper I8 → red + |
| OLED GND | J9, jumper I9 → black − |

Rows 6 and 7 share signals across F–J on the same side of the breadboard. Both sketches try OLED addresses `0x3C` and `0x3D`. The row numbers describe the indoor build. Match signal names on any differently arranged board.

Use Arduino IDE with Espressif Systems ESP32 support, Adafruit BME280, Adafruit SSD1306 and dependencies. Select the connected board’s actual COM port and use 115200 baud for Serial Monitor. Verify the correct sketch before uploading. Check the OLED and the matching readings URL afterward. Bringing the outdoor sensor inside for maintenance can affect the day’s high and end a freeze.

## Dashboard behavior to preserve

- **☰** in the upper right opens Mountain Lodge, Vintage Instrument, Simple or Detailed view, full screen and About. Date and time sit together on the left. Keep text readable across the room and controls usable by touch. Preferences are per browser and address.
- Tap readings for 3h, 6h, 12h, 24h, 7d or 30d history. The longer ranges offer daily highs and lows with times. Simple history and freeze dialogs close after 30 seconds of inactivity.
- Detailed view shows today’s extremes with times and trend changes over 1, 3, 6, 12 or 24 hours. Compare persists across measurement changes. Gold means outdoors and blue means indoors. Differences are indoor minus outdoor, with humidity in percentage points. Matching allows 90 seconds.
- Use Mountain Time with daylight saving. Daily extremes start at midnight. An outdoor freeze requires **below 32°F**. At or above 32°F the timer resets. Rebooting interrupts the current timer. The longest counter uses a **noon-to-noon** window so a cold night spans midnight. It requires clock sync. The Longest marker in history refers to the selected range (24h, 7d or 30d).
- Pressure is actual station pressure. The vintage dial uses 750–850 hPa for local elevation. Revisit that range, timezone and network addresses for a second location.

## Operations and history

Use your configured SSH account for the home server. The main Compose project lives in `~/weather-station` and restarts unless stopped. The separate `weather-remote` project lives in `~/weather-station/remote`. See the [deployment guide](MountainLodge/README.md).

- Check [outdoor and version status](http://10.0.0.11:8732/api/weather) and [indoor status](http://10.0.0.11:8732/api/indoor). Check timestamps as well as `storageOK`. A loaded page alone does not prove the sensors are current.
- On Ubuntu, run `docker compose ps` and `docker compose logs --tail 30 dashboard` from the main project directory. For remote access, check `docker compose exec private-link tailscale serve status` from the remote directory.
- The authoritative rolling 30-day logs are `data/indoor-history.jsonl` and `data/outdoor-history.jsonl` on Ubuntu. Preserve both, the `releases/` directory and Tailscale state during migrations. Back up before editing data. Windows logs are independent. Outages can leave gaps.
- The launcher uses `releases/active.json` ahead of the packaged `app/` directory. It backs up the logs during upgrades and supports rollback. Replacing only the packaged files may leave the active release unchanged.

## Code and release workflow

The main application is in [MountainLodge](MountainLodge/). Start with `public/index.html`, `public/style.css` and `public/app.js` for UI work. Server routes are in `server.mjs`, polling and history in `station.mjs`, freeze history in `freeze.mjs`, update checks in `updates.mjs` and deployment switching in `launcher.mjs`.

1. Check `git status -sb`. Use Node.js 22 or newer for local development. Run `node --check MountainLodge/public/app.js`, `node --test MountainLodge/updates.test.mjs` and `git diff --check`. For UI work, check both themes and layouts on a phone and a 10-inch touchscreen, including 1280×800 and 1024×600.
2. For a release, add a plain-text entry at the top of the changelog in `MountainLodge/public/index.html`. Keep each entry on one line in the existing `<li><b>1.0.N</b> Description</li>` format. The update preview reads added entries from the GitHub comparison and falls back to commit summaries.
3. Every push to `main` triggers [the version workflow](.github/workflows/version.yml), including documentation-only pushes. The patch number is the workflow run number minus one. Verify the tag and commit instead of assuming the next number.
4. The dashboard checks GitHub every five minutes. A green dot appears on ☰. Open **About → What’s new**, review, then choose **Install update → Confirm install** when ready. Dashboard updates cover the allowlisted server and web files only. ESP32 firmware, the launcher, Compose and remote proxy require separate deployment.
5. Verify the installed version, both fresh sensor timestamps, both storage flags, history continuity and home and Tailscale access. Keep this handoff current after significant changes.

## Planned work

The current Ubuntu hub is working. The longer-term goal is a self-contained Raspberry Pi 5 hub with a 10-inch touchscreen and a handmade wooden picture-frame enclosure. Future wireless battery sensors are planned around Seeed Studio XIAO ESP32-C5 boards. Power budget, sleep intervals, reporting protocol and C5 wiring are still design decisions. A sleeping sensor may need to send readings when awake instead of waiting for the hub to poll it. A second installation should have independent settings and history.
