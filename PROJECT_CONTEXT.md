# Weather Station project handoff

The root `AGENTS.md` directs Codex to read this handoff and then `PROJECT_LOCAL.md` when available and [TASKS.md](TASKS.md) at the start of each task. Keep the local notes private. See [the quick start](README.md) for setup.

## Start here in a new conversation

- Confirm the checkout with `Get-Location` and `git rev-parse --show-toplevel`. Check the installed version under **☰ → About** before preparing a release.
- The Git repository is [thedoghouse-dev/weather-station](https://github.com/thedoghouse-dev/weather-station), branch `main`.
- Preserve the station’s history. Limit weather work to its own services. Avoid host restarts and changes to unrelated containers.
- Keep private settings out of chat, screenshots and commits. Both sketches use ignored `WifiSettings.h` files. An old outdoor `AdafruitSettings.h` may remain locally. The current station has no Adafruit IO dependency.

## December 24, 2026 Digital slideshow

See [slideshow controls](MountainLodge/README.md#sharing-background-photos). The browser stores ordered background IDs, minutes per image and start time in `digitalSlideshow`. The Digital view uses elapsed time to resume after a reload or sleeping tab. A successful gallery refresh prunes deleted photos. A failed request preserves the selection. With one image left the slideshow ends on that image. With none left it returns to Mountain Lodge. Private photos stay local. No server or proxy change is needed.

## December 24, 2026 indoor polling verification

The owner installed v1.0.37 from the phone. GitHub main, tag and hub matched `5aedce9`. The updater reported current. LAN and Tailscale served the exact assets and fresh readings. Both SQLite quick checks passed. Both backups matched log prefixes with four new indoor and three new outdoor rows, strictly increasing timestamps and no temperature mismatches against the archive. All 18 tests passed.

Both paths showed two indoor retries, one recovery and one failed poll with a timeout since startup. Counters stayed unchanged during monitoring. All 41 checks over two minutes returned a reading (nine distinct timestamps, oldest observed age 12.2 seconds). Both boards answered 90 of 90 pings and 12 of 12 direct requests. Indoor responses took 25–419 ms. The previous indoor test lost 23 of 90 pings. The improvement in packet loss may be temporary and cannot be attributed to the retry logic.

## December 24, 2026 indoor polling investigation

On v1.0.36 a failed request immediately cleared the indoor sample. Direct hub checks found intermittent communication delays on both boards and higher packet loss indoors. An indoor connection took 4.24 seconds to establish and returned valid readings after 7.40 seconds. No BME280 error response was observed. The exact cause of packet loss remains unknown.

Starting with v1.0.37, the primary indoor poll retries a timeout or network error once with an eight-second limit after the normal four-second attempt. If transport fails again, the last valid sample remains available only until its original age reaches 45 seconds. HTTP errors and invalid data clear it immediately. Reused samples never enter history. The 15-second cadence, outdoor freeze handling and extra sensors are unchanged.

After installation compare changes in `/api/indoor` → `link` counters (retries, recovered, failedPolls, lastError, lastErrorAt) with log gaps and direct board timings. Counters reset with the hub process. Compare packet loss and request times at the usual position and closer to the access point with the same power source. Moving the board affects indoor history. Coordinate a location test with the owner.

## December 24, 2026 shared photo gallery

The owner installed v1.0.36 from the phone. GitHub main, tag and hub matched `53d8f93`. Both paths served exact assets and the updater reported current. Isolated Edge uploaded the bundled mountain image through Tailscale at phone size. LAN and remote JPEGs matched byte for byte. The LAN display decoded the selected image before and after reload. Remote removal restored the original gallery and the display fell back to Mountain Lodge on reopening. Both SQLite quick checks passed. Both primary logs retained their backup prefixes and added three samples each. All archived temperatures matched. Indoor live readings intermittently dropped out and recovered. See [known issues](TASKS.md#known-issues-and-limitations).

See [photo sharing and proxy deployment](MountainLodge/README.md#sharing-background-photos). Shared JPEGs are in a separate `station-photos.sqlite` beside the logs. GET /api/photos lists IDs and numbers. GET /api/photos/<id> serves a photo. Upload via POST to the collection or DELETE an individual photo with the X-Station-Photo header set to 1. The remote proxy requires separate deployment for these writes. Keep the live upstream host when updating it.

Selections remain per browser. Existing private photos stay in IndexedDB unless explicitly copied to the hub. The gallery refreshes on opening and every 30 seconds while open or displaying a shared photo. The image policy now permits data and blob images for built-in scenes and private photos. Earlier selection checks did not establish that those images decoded.

## December 24, 2026 Digital backgrounds

The owner installed v1.0.35 from the phone. GitHub main, tag and hub matched `375a194`. The updater reported current. LAN and Tailscale served identical release files. Isolated Edge checked all three views, the gallery and dew point graphs at 390×844, 1024×600 and 1280×800 on both paths. Photo import, invalid file rejection, reload, removal and scene restoration passed. Both logs retained the full backup prefix and added two readings each. First gaps were 62 and 63 seconds. SQLite quick_check passed and all archived temperatures matched the logs. All 16 Node tests passed.

Digital and Analog are the menu names for Mountain Lodge and Vintage Instruments. Keep the stored theme IDs `lodge` and `vintage` for existing displays. **☰ → Digital background** opens a gallery from any theme. Choosing a tile opens Digital. Mountain Lodge remains the default. Pine Lake and Red Mesa are drawn offline by `landscape` in `public/app.js`. Add future scenes to the map in `setupBackgrounds`.

The selected ID uses localStorage (`digitalScene`). Photos are browser-local JPEG copies up to 2560 pixels on the long edge in IndexedDB (`weather-backgrounds`). They stay separate by browser profile and address. Clearing site data removes them. The hub never receives or backs up photos.

## December 24, 2026 dew point

The hub calculates dew point in `station.mjs` using the Magnus approximation over liquid water, including below freezing. Each value uses temperature and relative humidity from the same sample. Missing inputs and zero humidity yield no value. The sensor firmware, freeze logic and stored rows are unchanged. The 400-day archive lacks humidity, so use the rolling 30-day logs for dew point.

Tap **Dew point** below the readings or dials, or **Dew** in Data View. The primary history routes end in `dewpoint` and `indoor-dewpoint`. Extra sensors use `/api/history/<id>/dewpoint`. The hub returns °F and the dashboard converts values and differences for °C. Local checks covered all three themes at 360×740, 390×844, 1024×600 and 1280×800. See [the tracker](TASKS.md) for deployment status.

## December 24, 2026 dashboard update verification

The owner installed v1.0.33 from the phone. The hub matched tag `v1.0.33` at `d0193f1` and reported current. Both access paths served the tagged HTML, JavaScript, CSS and image. Both sensor logs retained their backup prefixes and appended samples. SQLite quick_check passed and archived temperatures matched both logs. All 15 tests passed.

For a documentation-only push, check that GitHub advances `main` without running the version workflow or changing the latest tag. Then request a fresh update check and confirm the installed revision remains current with no update notice.

## December 24, 2026 outdoor firmware prepared locally

RoomComfort.ino and FreezeDiagnostics.h are pending a USB upload to the outdoor ESP32 Dev Module when the owner brings it inside. The hub updater does not install firmware. After upload, open Outdoor sensor diagnostics on the board's own page or GET /diagnostics. Verify uptime, boot reason, BME280 failed sample count since boot and the last freeze reset in Mountain Time. The original /readings format is unchanged.

The last reset and active flag use a separate Preferences key. A reboot during a freeze records the boot cause and estimates restart time after clock sync. A power outage's start time is unknown. Subsequent thaws or errors ending a new freeze replace the last event. No retrospective diagnosis of earlier firmware is possible.

## December 24, 2026 outdoor freeze correction

The owner installed v1.0.32 from the phone. GitHub main, tag and installed revision matched 471a064. All 13 tests passed. Both network paths served matching assets and reported the same active freeze. Elapsed time from the first cold sample matched the dashboard across the outdoor counter reset. Both sensor logs retained their backup prefixes and appended readings. SQLite quick_check passed and archived temperatures matched both logs.

The dashboard recovers the original freeze start after an outdoor counter reset when the adjacent readings are both at or below 30°F and at most three minutes apart. Near freezing a reset can indicate a brief thaw. The board and its noon-to-noon record are unchanged. The hub recalculates from existing samples without rewriting history.

## Next session on December 21, 2026

The owner wants to assess NWS forecast accuracy overnight without direct sunlight on the exposed outdoor sensor. v1.0.31 is live. No update or repair is pending. The hub keeps collecting with the dashboard closed.

For the December 20-21 comparison, check archive health and read the completed NWS overnight low period after 6 AM MST. Compare the forecast saved before the period began with the minimum outdoor reading in that exact interval. Report the time of the minimum. Separately, use Hourly, Latest before start and Nighttime for full hours between sunset and sunrise. Summarize count, mean absolute error, forecast minus measured bias and share within 2 degrees F. Check coverage and exclude incomplete hours. Use the local handoff for the saved baseline.

Compare with the first daylight results cautiously. Direct sunlight may affect the exposed sensor, and a single night cannot establish persistent NWS bias. Longer lead times will populate as history accumulates.

## December 20, 2026 filter verification

**v1.0.31 is installed and verified.** The owner installed it from the phone. GitHub main, tag and hub matched fb431e3. LAN and Tailscale served the exact assets. Live phone and touchscreen layouts showed matching counts, chart points and scores for all three filters. Both sensor logs retained their backup prefixes and appended readings. SQLite quick_check passed and all nine hourly pairs matched raw data. Daily periods and longer leads still need time to accumulate.

All Hours includes sunrise and sunset transition hours. Daytime and Nighttime require a full hour inside the corresponding solar interval at the saved location. For daily forecasts they select NWS highs and lows respectively. The controls filter the loaded page locally.

## December 20, 2026 Forecast Accuracy verification

**v1.0.30 was installed and verified.** The owner installed it from a phone. GitHub main, the tag and the hub matched `7533d39`. No update or repair is pending.

- Open **☰ → Forecast Accuracy** in any theme or tap a forecast day and choose **Forecast Accuracy**. Compare hourly averages over 24 hours, 3 days or 7 days, or daytime highs and overnight lows over 7, 14 or 30 days. Arrows page through older periods. Tap a row for the saved time and sample count.
- Compare the last forecast saved by the period start or at least 1, 3 or 5 days ahead. Use the capture timestamp to avoid hindsight. Match the same location and the exact NWS interval, including overnight and daylight saving changes. Times display in Mountain Time.
- The chart and table show NWS and outdoor temperatures. Only completed pairs with at least 80% of expected minute samples and no gap over 15 minutes count. Missing values show a dash. Average error uses absolute differences. Bias is forecast minus actual, so positive means the forecast was warmer. The hit rate uses ±2°F or ±1°C in the selected unit.
- `GET /api/history/accuracy?kind=hourly&hours=24&lead=0&offset=0` reads the local archive. Use `kind=hourly` with 24/72/168 hours or `kind=daily` with 168/336/720 hours. Lead is 0/24/72/120 hours and offset is hours back from the latest full hour. See `temperatureArchive().accuracy` in `MountainLodge/station.mjs`, the route in `server.mjs` and the Forecast Accuracy block in `public/app.js`.
- All 11 Node tests passed. Coverage includes capture cutoffs, location and sensor isolation, incomplete observations, overnight extremes and a daylight saving transition. Edge simulations covered all three themes at phone and touchscreen sizes. A rounding error at the inclusive tolerance boundary was corrected and retested.
- LAN and Tailscale served identical release assets. Live Edge checks at 1024×600 and 390×844 opened both entry points. Nine hourly pairs and all scores matched independent calculations from raw outdoor logs and saved NWS snapshots. Both backups matched their live log prefixes, each with 536 new samples. SQLite integrity and all archived temperature comparisons passed.

**Next check** — Once enough history has accumulated, verify completed daytime and overnight periods and the 1-, 3- and 5-day comparisons on the live station. These were still accumulating at handoff. No new feature has been selected.

## December 20, 2026 archive rollout

**v1.0.29** was published, installed on the hub at the owner's request and verified at `f9d5e50` before v1.0.30. All nine archive-era tests passed. The initial import preserved 6,901 existing temperature samples. Forecast history begins at first capture, with no reconstructed predictions.

- `temperatureArchive` in `MountainLodge/station.mjs` stores 400 days in `data/temperature-history.sqlite` using built-in Node SQLite (tested on Node 22.20 and hub 24.24). Preserve it during migrations. Use an SQLite-consistent backup. The normal dashboard installer only backs up the two primary JSONL files. The 30-day JSONL history and chart ranges are unchanged.
- The actual table stores sensor ID, UTC epoch milliseconds, °F and rounded location point. Startup imports available observations once. Older imported readings have no known location. Forecast history starts at installation. No earlier predictions were reconstructed.
- `collectForecast` in server.mjs runs at startup, on settings saves and on a background timer. Fetches are shared with the strip, due every 30 minutes with independent five-minute retry. `GET /api/history/status` reports archive health, counts, timestamps and current-point feed states without fetching forecasts.
- The forecasts table stores point, kind (daily or hourly), grid URL, NWS update time (issued), generated time, first capture and lastSeen in epoch milliseconds. Decode periods with `JSON.parse(inflateRawSync(row.periods))` using node:zlib. These are the original valid NWS periods with ISO startTime/endTime and temperature in °F. Identical consecutive forecasts with the same issuance update lastSeen.
- For fair comparisons, use only forecasts captured before the prediction cutoff, match the same location and valid time window, and flag missing observations. Day/night periods can cross midnight. Account for direct sun at the outdoor sensor.

## December 18, 2026 handoff

**v1.0.28 was installed and verified on December 18.** The Ubuntu hub, GitHub `main` and tag `v1.0.28` matched `fc8efd1`. The owner installed it from a phone. Both network paths served the release files, both sensors were live and both histories retained their pre-update contents and continued growing. No update or repair is pending. See the private local notes for installation details.

| Release | Commit | Changes |
| --- | --- | --- |
| v1.0.10 | `1af1c32` | Documented the setup, wiring, dashboard updates and handoff. |
| v1.0.11 | `0231215` | Added shared device names, Settings, additional Wi-Fi sensors and individual histories. |
| v1.0.12 | `5ebd1cd` | Added pressure under each humidity reading, a rolling 24-hour chart, smaller freeze timers and a dotted freezing line in Simple Mountain Lodge. |
| v1.0.13 | `2a5538d` | Smoothed the overview lines and marked the latest readings. Full history still shows the original measurements. |
| v1.0.14 | `0ed3b9b` | Moved humidity and pressure inside each Simple Vintage temperature gauge, removed the central barometer, added the shared chart and corrected numerical changelog ordering. |
| v1.0.15 | `759af7e` | Added station location, local sunrise and sunset, lunar phases and automatic Mountain Lodge day and night scenery. |
| v1.0.16 | `f492d01` | Distinguished tonight’s expected moon phase during daylight from the current phase at night. |
| v1.0.17 | `794a434` | Overlaid the 24-hour chart on the Simple Mountain Lodge landscape. |
| v1.0.18 | `ce5d323` | Added tappable droplet and pressure gauge icons to both Simple themes. |
| v1.0.19 | `9545f74` | Added the longest recorded freeze over 30 days with its duration and times. The next release moved it into history. |
| v1.0.20 | `d533010` | Added shared °F/°C settings, an ice cube and current duration in Simple view, and a longest-freeze summary above the history table. |
| v1.0.21 | `77bdc14` | Added day and night progress between consecutive solar events, with dates and percentage elapsed in Sun & Moon. |
| v1.0.22 | `278f945` | Added sun and crescent icons at the ends of the progress bar. They swap sides at sunrise and sunset. |
| v1.0.23 | `963ead2` | Added the five-day NWS forecast, offline GeoNames lookup and the About tagline. |
| v1.0.24 | `a9e0377` | Centered the date and time while keeping the menu on the right. |
| v1.0.25 | `07c7788` | Added the active NWS alert banner, details and menu status. |
| v1.0.26 | `d1717cc` | Replaced the Simple/Detailed toggle with three themes and an interactive Data View. |
| v1.0.27 | `bdb5be9` | Added the shared sun, moon and progress display to Vintage Instruments. |
| v1.0.28 | `fc8efd1` | Added polished brass rims, recessed dial faces, glass reflections, new needles and a walnut panel. |
| v1.0.29 | `f9d5e50` | Added 400 days of local temperature and NWS forecast history. |
| v1.0.30 | `7533d39` | Added Forecast Accuracy with hourly and day/night comparisons. |
| v1.0.31 | `fb431e3` | Added All Hours, Daytime and Nighttime filters to Forecast Accuracy. |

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

## Devices and shared settings

- **☰ → Settings** saves names, extra sensor addresses, station location and temperature unit in `devices.json` beside the outdoor history. Preserve the entire data directory when moving or backing up the hub. The launcher’s automatic upgrade backup covers only the two original logs. Anyone with dashboard access can edit these settings.
- `temperatureUnit` is `F` by default or `C`. The hub shares it across screens. Keep sensor feeds, stored readings and freeze calculations in Fahrenheit. Convert display values, chart axes, daily extremes, comparisons, trends, extra sensors, freeze lows and Vintage scales consistently. Temperature differences use only the scale factor.
- Location search accepts a US ZIP, city and state or full address. The browser extracts a ZIP or city and state for offline lookup on the hub using GeoNames US postal data (CC BY 4.0). ZIPs use postal coordinates and cities average the matching postal coordinates. Select a town or enter coordinates manually. The hub stores the location name and coordinates. Station times still use `America/Denver`. Without a location, the scenery defaults to daylight from 7 AM to 6 PM MT and the meter is hidden.
- The two original roles retain their histories, freeze behavior and comparison. Up to 14 additional always-on HTTP sensors can use **More sensors** for live readings and individual graphs. Their reserved private IPv4 addresses must share the outdoor board’s /24. Their log names use stable UUIDs. Removing a sensor leaves its log on disk, and re-adding creates a fresh ID. Sleeping devices still need a reporting protocol.

- Use unique names of 1–20 characters. The original IDs remain `outdoor` and `indoor`. Edit an extra device’s address in place to keep its history. Added boards must serve numeric `f`, `rh` and `hpa` over HTTP at `/readings`. **More sensors** appears once an extra sensor is saved.
- `GET /api/weather` includes `settings` with the device list, configuration version and `configError`. Other screens pick up changes on the next poll. `POST /api/devices` checks the settings version to prevent overwriting another screen’s changes. If a save conflicts, reopen Settings. Extra logs use `data/<uuid>-history.jsonl`.

## Dashboard behavior to preserve

- **☰** in the upper right opens Mountain Lodge, Vintage Instruments, Data View, Weather alerts, full screen, Settings and About. Date and time are centered together. Keep text readable across the room and controls usable by touch. Theme and chart preferences are per browser and address. The instrument themes keep their former Simple layouts. On first load, a saved `simpleView=false` migrates to Data View. Other browsers retain their instrument choice or default to Mountain Lodge.
- **Mountain Lodge and Vintage Instruments** show each sensor’s humidity (%) above pressure (hPa). Tap the droplet or gauge reading for its history. Vintage fits both inside each temperature dial. Mountain Lodge overlays the chart on the landscape. The rolling 24-hour chart includes a dotted 32°F or 0°C line. Tap it for both original traces. Closing the comparison restores the previous Data View chart selection.
- **Sun & Moon in both instrument themes** uses `sunTimes`, `skyInterval` and `updateSky` in `public/app.js`. Daylight runs from sunrise to sunset with a gold sun-to-moon bar. Night runs from the last sunset to the next sunrise with a blue moon-to-sun bar. Use adjacent dates and actual timestamps across midnight and daylight saving changes. The center icon shows the sun with tonight’s phase caption by day and the current moon phase at night. Tap for event dates, times, percentage elapsed, lunar illumination and location settings. Vintage places the control between the dials in landscape and below them in portrait.
- **Instrument freeze history** opens from the ice cube and current duration. The default is 30 days. Selecting 24 hours, 7 days or 30 days updates the longest recorded duration and start/end times above the newest-first table. Ties show the newest occurrence in the summary. Preserve gap, partial and ongoing indicators. Data View’s noon-to-noon counter is separate.
- In `public/app.js`, `drawTemperatureTrend` draws the overview. `addTrace` separates gaps longer than three minutes. Only the overview uses `smoothTemperature`, a weighted average with up to five samples on each side. It preserves endpoints and readings adjacent to freezing crossings. Keep smoothing out of stored data, detailed graphs, extremes and freeze calculations.
- Tap readings for 3h, 6h, 12h, 24h, 7d or 30d history. The longer ranges offer daily highs and lows with times. Instrument history and freeze dialogs close after 30 seconds of inactivity.
- **Data View** lists all configured sensors, timestamps, online or storage status, temperatures, relative humidity and station pressure. Tap a value for its graph and today’s extremes with times. The graph sits on the right or below the table on phones. Larger sensor lists scroll. Single line graphs show low, high, sample mean and count. The history panel is shared with the instrument dialogs. Preserve the selected sensor and range when returning to Data View.
- The original pair has 1, 3, 6, 12 and 24-hour trend choices. Compare persists across primary measurement changes. Gold means outdoors and blue means indoors. Differences are indoor minus outdoor, with humidity in percentage points. Matching allows 90 seconds.
- Use Mountain Time with daylight saving. Daily extremes start at midnight. An outdoor freeze requires **below 32°F (0°C)**. At or above freezing the timer resets. Rebooting the outdoor board interrupts the current timer. Its noon-to-noon counter requires clock sync.
- Pressure is actual station pressure in hPa. Vintage has two temperature dials with humidity and pressure inside each. In `public/app.js`, `finishInstruments` draws the walnut and `brassRing` rims once on first use. SVG scales and needles stay live. The 240° sweep spans −40 to 120°F or −40 to 50°C. When changing needle geometry, check the CSS pivot against the brass cap and verify both units and all six tap targets.

## Operations and history

Use your configured SSH account for the home server. The main Compose project lives in `~/weather-station` and restarts unless stopped. The separate `weather-remote` project lives in `~/weather-station/remote`. See the [deployment guide](MountainLodge/README.md).

- Check [outdoor and version status](http://10.0.0.11:8732/api/weather) and [indoor status](http://10.0.0.11:8732/api/indoor). Check timestamps as well as `storageOK`. A loaded page alone does not prove the sensors are current.
- On Ubuntu, run `docker compose ps` and `docker compose logs --tail 30 dashboard` from the main project directory. For remote access, check `docker compose exec private-link tailscale serve status` from the remote directory.
- The rolling 30-day dashboard logs are `data/indoor-history.jsonl` and `data/outdoor-history.jsonl` on Ubuntu. Preserve both, the SQLite archive at `data/temperature-history.sqlite`, the `releases/` directory and Tailscale state during migrations. Back up before editing data. Windows logs are independent. Outages can leave gaps.
- The launcher uses `releases/active.json` ahead of the packaged `app/` directory and supports rollback. Replacing only the packaged files may leave the active release unchanged.

## Code and release workflow

The main application is in [MountainLodge](MountainLodge/). Start with `public/index.html`, `public/style.css` and `public/app.js` for UI work. Server routes are in `server.mjs`, polling and history in `station.mjs`, freeze history in `freeze.mjs`, update checks in `updates.mjs` and deployment switching in `launcher.mjs`.

1. Check `git status -sb`. Use Node.js 22.20 or newer for local development. Run `node --check MountainLodge/public/app.js`, `node --test MountainLodge/updates.test.mjs MountainLodge/devices.test.mjs` and `git diff --check`. For UI work, check all three themes on a phone and a 10-inch touchscreen, including 1280×800 and 1024×600.
2. For a release, add a plain-text entry at the top of the changelog in `MountainLodge/public/index.html`. Keep each entry on one line in the existing `<li><b>1.0.N</b> Description</li>` format. The update preview reads added entries from the GitHub comparison and falls back to commit summaries.
3. Only pushes to `main` changing files installed by `updates.mjs` trigger [the version workflow](.github/workflows/version.yml). Keep both file lists in sync. Documentation-only pushes need no changelog entry or tag. The patch number is the workflow run number minus one. Verify the tag and commit instead of assuming the next number.
4. The dashboard checks GitHub every five minutes. A green dot appears on ☰. Open **About → What’s new**, review, then choose **Install update → Confirm install** when ready. Dashboard updates cover the allowlisted server and web files only. ESP32 firmware, the launcher, Compose and remote proxy require separate deployment.
5. Before a phone test, verify that the latest numbered tag points to the intended commit on `main`. Later documentation commits may put `main` ahead of that tag. Check `/api/updates/check` for the matching `update.target` and `updateInfo.availableVersion`. From v1.0.33 the updater waits for a tag. Older versions follow the branch tip directly. Allow time for publication and wait at least 10 seconds between manual checks.
6. After installation, verify the installed version and revision, both fresh sensor timestamps, both storage flags, history continuity and home and Tailscale access. Keep this handoff current after significant changes.

## Offline lookup, forecast and alerts

- The hub uses 40,979 US GeoNames postal records for `/api/locations`. Existing saved coordinates are preserved. Open-Meteo is no longer used. To refresh, extract US.txt from [GeoNames US.zip](https://download.geonames.org/export/zip/US.zip) and run `node MountainLodge/build-postal.mjs path/to/US.txt`. The compressed directory is embedded at the end of `server.mjs` for the fixed updater file list. Keep application edits above the generated marker and retain CC BY 4.0 attribution in Settings.
- With a saved location, the hub sends coordinates rounded to two decimal places to the National Weather Service (NWS). Sensor readings stay local. Both services share results across displays, require no API key and run independently of sensor logging. Without a location the strip is hidden.
- **Forecast** uses `GET /api/forecast`. The hub caches the grid lookup for a day and forecast for 30 minutes. On failure it retries after five minutes and labels cached data for up to six hours. Tap a day for individual periods, wind, precipitation and issue time. The strip uses the first period for the icon and precipitation probability. It can start with Tonight. Numeric temperatures follow Settings and NWS descriptions retain their original units.
- **Weather alerts** uses `GET /api/alerts` and a one-minute cache. The banner shows the highest-severity active alert and a count of others. Tap for affected areas, expiry and instructions. Check **☰ → Weather alerts** to distinguish no active alerts from unavailable data. Keep official warning notifications enabled. Test alerts, fake clocks and simulated sensors only in an isolated instance with temporary logs.

## Product direction

The About tagline saved for future marketing is “No subscription, no account required. Your weather data stays in your home.”

Prefer key-free services compatible with potential US hardware sales. The free hosted Open-Meteo service restricts commercial use. Recheck provider terms and data credits before selling. USDA SNOTEL snowpack, air quality, predicted freezes, weather-driven scenery and other additions are ideas only. Forecast collection and Forecast Accuracy are live.

## Planned work

The current Ubuntu hub is working. The longer-term goal is a self-contained Raspberry Pi 5 hub with a 10-inch touchscreen and a handmade wooden picture-frame enclosure. Future wireless battery sensors are planned around Seeed Studio XIAO ESP32-C5 boards. Power budget, sleep intervals, reporting protocol and C5 wiring are still design decisions. A sleeping sensor may need to send readings when awake instead of waiting for the hub to poll it. A second installation should have independent settings and history.
