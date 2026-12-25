# Weather Station tasks

Last updated December 24, 2026. **v1.0.37 is installed and verified.** Indoor readings were stable in the follow-up test. The cause of earlier packet loss remains open. The outdoor firmware has its own installation step. See [project context](PROJECT_CONTEXT.md) for architecture, release procedures and dated verification notes.

## In progress

- [ ] **Indoor reliability** — December 24, 2026. Coordinate a closer-to-access-point comparison to isolate the cause of packet loss. See the [indoor polling investigation](PROJECT_CONTEXT.md#december-24-2026-indoor-polling-investigation).

- [ ] **Outdoor freeze diagnostics** — Prepared local changes in `RoomComfort/RoomComfort.ino` and `RoomComfort/FreezeDiagnostics.h`. The board page and `/diagnostics` expose boot and sensor information. The existing `/readings` format stays intact. Waiting for the outdoor ESP32 to be available indoors for USB upload. Compile and upload the outdoor sketch, then check the OLED, normal readings, uptime, boot reason, BME280 failure count and last freeze reset in Mountain Time.
- [ ] **Touchscreen enclosure** — Prepared the frame layout, vent cover, test ear, original pivot clips and recessed V2 clips. The local `Enclosure/Print-order-V2.txt` describes the six parts for one station. Only digital checks are documented. Confirm permission before sharing the original housing for outsourced printing. Trial fit one V2 clip with the actual screw, washer and cover ear before printing the full set. Dry-fit the rails, screen, Pi, cooler and cables, then check wall clearance, mounting and operating temperatures.

## Pending verification

- [ ] **Digital slideshow** — December 24, 2026. Publishing for phone installation. Isolated Edge verified one-minute rotation, simulated five-minute boundaries and looping, editing, reload, deletion and gallery outage handling at phone and touchscreen sizes. All 18 Node tests passed. After owner installation check both paths, slideshow timing and history continuity.

- [ ] **December 20–21 overnight forecast** — No final comparison is recorded. Check archive coverage for that specific night. Compare the NWS low captured before the period with the measured minimum and its time. Separately report complete nighttime hours, mean absolute error, forecast minus measured bias and percentage within ±2°F. Use the [overnight comparison instructions](PROJECT_CONTEXT.md#next-session-on-december-21-2026).
- [ ] **Forecast lead times** — Check completed daytime highs and overnight lows and the 1-, 3- and 5-day forecasts against stored observations as eligible pairs become available. Verify capture cutoffs, location, period boundaries and sample coverage. Record any gaps. See [comparison rules](PROJECT_CONTEXT.md#december-20-2026-forecast-accuracy-verification).

## Known issues and limitations

- December 24, 2026 — Indoor missed 23 of 90 pings, outdoor 5 of 90. Indoor returned a valid sample in 7.4 seconds, beyond the four-second hub timeout. In a separate six-poll timing trial two stalls outlasted both attempts. No indoor log gap exceeded 104 seconds over the preceding day. Physical cause unresolved.

- Direct sun can warm the exposed outdoor sensor. Compare multiple nights before drawing conclusions about forecast bias.
- Earlier firmware cannot identify the cause of a past freeze reset. New diagnostics retain only the latest event. A reboot time cannot establish when power was lost.
- A counter reset near freezing can represent a real thaw. The dashboard only joins cold samples under the v1.0.32 conditions below. The board's noon-to-noon record is separate.
- Automatic upgrade backups cover only the two primary logs. Preserve settings, extra histories and a consistent SQLite backup separately for migrations or repairs.

## Planned

- [ ] Build a standalone Raspberry Pi 5 hub with a 10.1-inch touchscreen and a wooden picture frame. Validate the enclosure prototype above before final assembly.
- [ ] **Outdoor Sensor V2 — XIAO ESP32-C5 Battery-Powered Conversion** (planned December 24, 2026). Build a separate prototype and keep the existing ESP32 as the primary outdoor sensor throughout testing.
  - [ ] Confirm BME280 wiring for the Seeed Studio XIAO ESP32-C5. Decide whether to retain the OLED, choose a battery and set a battery life target.
  - [ ] Choose a deep sleep interval and how the prototype will report to the hub when awake. Give it a separate sensor ID and history so test readings stay out of the outdoor record.
  - [ ] Run both sensors side by side outdoors under the same conditions. Compare temperature, humidity and pressure at matching times. Check for missed reports, measure battery use and verify freeze tracking across sleep and wake cycles.
  - [ ] Review the results before replacing the original sensor. Once the prototype passes, switch the outdoor role to V2, verify that new readings continue the existing history and keep the original board available for rollback.
- [ ] Set up a second independent station with separate settings and history.

## Ideas

Explore USDA SNOTEL snowpack, air quality, predicted freezes and weather-driven scenery. Potential hardware sales remain exploratory. Revisit provider terms and attribution before pursuing sales.

## Completed

### Hardware, services and project maintenance

- [x] Built indoor and outdoor ESP32 stations with BME280 sensors, SSD1306 OLEDs and local Wi-Fi readings. Retired the DHT11 and removed the Adafruit IO dependency. Added outdoor freeze timing and a noon-to-noon record.
- [x] Set up the always-on Node.js dashboard in Docker, private Tailscale access and a separate Windows launcher. Added 15-second polling, per-minute history, 30-day retention, offline and storage indicators and a timestamp-preserving outdoor import tool.
- [x] Built the original Mountain Lodge and Vintage views, touch graphs, daily extremes, trends, indoor/outdoor comparisons, differences and freeze history. Added Mountain Time and daylight saving handling.
- [x] Added GitHub update notices, manual revision checks, confirmed installs, primary log backups, startup checks and rollback before numbered releases.
- [x] Tested phone and touchscreen layouts, both temperature units, simulated sensors, offline history, alert states and day/night behavior. Verified archive comparisons against source readings. See [verification notes](PROJECT_CONTEXT.md).
- [x] December 22, 2026 — Restored dashboard access and sensor logging after network changes. Installation details stay in the local handoff.
- [x] December 24, 2026 — Added this tracker and [startup and maintenance instructions](AGENTS.md). Kept the private handoff excluded from Git.

### Dashboard releases

The [dashboard changelog](MountainLodge/public/index.html) records each release. Rows below group related changes, newest first.

| Version | Work completed |
| --- | --- |
| v1.0.37 | [Phone installation verified December 24](PROJECT_CONTEXT.md#december-24-2026-indoor-polling-verification) at `5aedce9`. All 18 tests passed. One retry recovered and one poll failed before monitoring. No missing indoor readings during the two-minute check. |
| v1.0.36 | [Phone installation and shared gallery verified December 24](PROJECT_CONTEXT.md#december-24-2026-shared-photo-gallery) at `53d8f93`. All 17 tests passed. Tailscale upload, LAN selection, reload, remote removal and fallback passed. Both databases and log prefixes checked. |
| v1.0.35 | Digital and Analog menu names, three scenes and browser-local photos. [Phone installation verified December 24](PROJECT_CONTEXT.md#december-24-2026-digital-backgrounds) at `375a194` with 16 passing tests, both access paths and continuous history. |
| v1.0.34 verification | December 24 on v1.0.35, live dew points and 17,223 historical values matched paired temperature and humidity readings on both access paths. |
| v1.0.34 | Added dew point to all three themes, including 30-day history, daily extremes, trends, comparisons and extra sensors. All 16 tests passed. Checked phone and touchscreen layouts with simulated data. |
| v1.0.33 | Restricted release tags to installable dashboard files and switched update checks to numbered releases. [Installation verified December 24](PROJECT_CONTEXT.md#december-24-2026-dashboard-update-verification) with 15 passing tests and continuous sensor history. |
| v1.0.32 | Recovered freeze duration across counter resets when both readings are at or below 30°F and at most three minutes apart. Installation verified December 24 with 13 passing tests, matching dashboard assets, continuous logs and SQLite checks. |
| v1.0.31 | Added All Hours, Daytime and Nighttime filters. Verified counts, chart points and scores on phone and touchscreen. |
| v1.0.30 | Added Forecast Accuracy charts, tables, paging, lead times, coverage checks, error, bias and hit rates. Verified nine hourly pairs against raw data. |
| v1.0.29 | Added the 400-day SQLite archive, background NWS snapshots and archive health reporting. Imported 6,901 temperature samples. |
| v1.0.27–v1.0.28 | Added Sun & Moon to Vintage Instruments and redesigned the dials with brass rims, glass reflections, needles and walnut backing. |
| v1.0.26 | Replaced the Simple/Detailed switch with three themes, including an interactive Data View with sensor rows and graphs. |
| v1.0.23–v1.0.25 | Added five-day NWS forecasts, offline GeoNames search, About tagline, centered date and time, and active weather alerts with details. |
| v1.0.21–v1.0.22 | Added day and night progress, solar event times, elapsed percentage and sun and moon endpoint icons. |
| v1.0.19–v1.0.20 | Added the longest freeze summary, moved it into range-based history, simplified the current freeze display and added shared °F/°C settings. |
| v1.0.15–v1.0.18 | Added station location, sunrise and sunset, automatic scenery, moon phase labels, landscape chart overlay and tappable humidity and pressure icons. |
| v1.0.12–v1.0.14 | Added pressure and the rolling 24-hour chart with a freezing line, smoothed the overview while preserving gaps and crossings, revised Vintage gauges and fixed changelog ordering. |
| v1.0.10–v1.0.11 | Documented wiring, setup, updates and handoff. Added shared names, Settings and individual histories for up to 14 additional always-on sensors. |
| v1.0.8–v1.0.9 | Added update previews, grouped date and time and introduced the shared menu with About and full screen. |
| v1.0.3–v1.0.7 | Adjusted header placement and typography, enlarged indoor readings and added the offline changelog. |
| v1.0.0–v1.0.2 | Automated patch tags, displayed the installed version, highlighted the longest freeze in the selected range and replaced location branding with compact controls. |
