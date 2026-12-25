# Weather Station dashboard

## Sharing background photos

For a rotating background, open **☰ → Digital background → Create slideshow** on the display. Tap at least two scenes or photos in playback order. The numbers show the order. Tap again to deselect. Choose a whole number of minutes per image (default 5), then tap **Start slideshow**. The list loops and resumes after a reload. Use **Edit slideshow** to change it or **Stop slideshow** to keep the current background. **Clear** resets the selection without deleting photos. Each browser and dashboard address remembers its own slideshow.

Open **☰ → Digital background → Upload to hub** on your phone. Open **Digital background** on the display and tap the photo. Each screen remembers its own selection. Anyone with station access can view or remove shared photos. Removing a shared photo returns screens using it to Mountain Lodge on their next gallery refresh.

**Add privately** keeps a browser-only copy. Use **Share on hub** to share a copy of an existing private photo. Clearing browser storage removes private photos. The browser converts JPEG, PNG or WebP files up to 20 MB to JPEG at most 2560 pixels on the long side. The hub accepts up to 50 photos of up to 6 MiB each. Original filenames stay on the device.

Preserve `station-photos.sqlite` in the data directory with a consistent SQLite backup. The automatic update backup covers the sensor logs only. Remote uploads and removal require a separate update of `remote/proxy.mjs`. Preserve the installation's upstream dashboard address and port using `STATION_HOST` and `STATION_PORT` in the proxy environment or the existing local defaults. Recreate only the proxy service after replacing the bind-mounted file. Older proxies still allow viewing photos and block remote changes.

## Installing updates

Open the upper-right menu and tap **About** to see the installed version, the last successful check in Mountain Time and **Check for updates**. A green dot on the menu means an update is available. Checks within ten seconds share a result. Checking never installs an update.

GitHub Actions creates a lightweight tag when a push to main changes at least one of the eight installable dashboard files. Documentation-only pushes skip the workflow. The patch number is the version workflow run number minus one. A push containing several commits gets one version. Rerunning the same workflow run keeps its number. Failed or skipped workflows may leave gaps. The dashboard checks tags again if a new version is still publishing. Docker caches the installed number in data/dashboard-version.json for offline restarts. Installation and rollback still use exact commit IDs.

The server checks GitHub for the highest numbered v1.0.x release on startup and every five minutes. Open **☰ → About** to read **What’s new** for the versions since your last install. If the comparison lacks complete release notes, the dashboard shows up to 12 recent commit summaries and links to the full comparison. **Changelog** lists releases already installed. To proceed, tap **Install update** and **Confirm install**. Anyone with dashboard access can do this, including through Tailscale. Keep access restricted to trusted users. Only trusted maintainers should be able to push to main.

The server checks that the selected revision is still the latest tagged release on main and ahead of the running version. It verifies the dashboard files against the Git tree before switching. There is a brief interruption during restart. The launcher backs up both logs to releases/ and keeps the previous application if the candidate fails its startup check. Existing tabs refresh when they detect a version change. Updates require GitHub connectivity. Weather collection works offline.

Documentation, tests and firmware alone do not trigger notices on v1.0.33 and later. The installer updates the Node server and web assets only. Firmware, the launcher, Docker configuration, extra files outside the list in updates.mjs and the Tailscale proxy require separate maintenance. A direct Windows launch supports notifications only.

For Docker, substitute the latest release tag for v1.0.33 and package the committed app from the repository root with the following command. Git embeds the installed revision in updates.mjs via export-subst.

```sh
git archive -o dashboard.tar v1.0.33 MountainLodge/server.mjs MountainLodge/station.mjs MountainLodge/freeze.mjs MountainLodge/updates.mjs MountainLodge/launcher.mjs MountainLodge/public
```

Extract the archive's MountainLodge contents into the mounted app directory. Create data/ and releases/ writable by UID 1000 before starting Compose. Preserve both directories on upgrades. The active revision in releases/active.json takes precedence over app/. To revert to the packaged app, stop the dashboard, move active.json to a backup location and start the dashboard. Old release folders remain for recovery. For manual copies set STATION_REVISION to the full installed commit hash in the container environment. In a source checkout the server can read Git HEAD at startup. Checks are skipped when the installed version is unknown.

## Home server

For remote access, connect the phone to the same Tailscale network and open [weather-station](http://weather-station/) using MagicDNS or the device's Tailscale IP. Test with Wi-Fi off. The Windows PC can stay off. The dashboard has no separate password, so anyone allowed by your Tailscale policy to reach weather-station on TCP 80 can read it.

The independent `weather-remote` Compose project lives in `~/weather-station/remote`. Its Tailscale Serve configuration forwards TCP 80 to a loopback-only proxy for the dashboard. No router forwarding is needed. From that folder, `docker compose exec private-link tailscale serve status` checks forwarding and `docker compose stop` pauses remote access alone. Preserve the state volume when updating. Reauthorize the device in Tailscale if its key expires.

Open [the weather station](http://10.0.0.11:8732/) on the home network. The Ubuntu server runs the dashboard in its own Docker Compose project under `~/weather-station`. Docker starts it at boot unless it has been manually stopped. Leave the Windows launcher closed during normal use. Display preferences are saved per browser and address.

From the server's weather-station directory, use `docker compose ps` to check status, `docker compose logs --tail 30 dashboard` for diagnostics, or `docker compose up -d dashboard` to bring it back after a manual stop. Keep the server at 10.0.0.11 and reserve 10.0.0.7 for the outdoor sensor and 10.0.0.12 for the indoor sensor. The dashboard has no sign-in. Keep it on the home network.

The dashboard mounts app/ read-only and data/ for both rolling 30-day logs. The changeover snapshot and previous dashboard are in backups/pre-local/ on Ubuntu. The old Adafruit settings are retained separately for rollback and are no longer mounted. The Windows copy has independent data.

In either Simple theme, tap a temperature, humidity or barometer reading to open its history. On the vintage dials, tap the % RH at the bottom for humidity. The barometer opens outdoor pressure. The pop-up supports all six ranges and Compare. Close it to return to Simple with the detailed graph settings preserved.

Choose **Simple view** in the upper-right menu to simplify the selected theme. Vintage Instrument shows the outdoor station pressure in hPa between two brass temperature dials with relative humidity on each face. Mountain Lodge shows the readings against a mountain panorama. Use the same menu to change themes or toggle full screen. Tap either freeze counter for the freeze log. **Detailed view** returns to the full dashboard with the selected theme and saved graph. The browser remembers the last view. The sun and crescent are decorative time-of-day symbols.

Tap Temperature, Humidity or Pressure in **Indoor vs outdoor** to graph the difference over any of the six ranges. The line shows indoor minus outdoor. Positive values mean higher indoors, negative values mean lower indoors, and a dashed zero line marks equality when zero is in view. Humidity uses percentage points. Each indoor sample is matched to the nearest outdoor reading within 90 seconds. Tap the line to see both readings. **Compare** switches to the two separate lines.

The Indoor panel reads temperature, relative humidity and station pressure from the IndoorWeather ESP32 every 15 seconds over home Wi-Fi. The dashboard server must be able to reach http://10.0.0.12/readings. If the address changes, set the INDOOR_HOST environment variable to the new IP address before starting the server, or reserve the original address for the device on your router.

Tap an indoor reading to graph it with the same ranges and daily summaries as the outdoor station. Freeze counters use only the outdoor station. The server collects samples even when the browser is closed. The Windows development copy saves separate logs under MountainLodge/ by default. The dashboard shows up to 30 days and trims the file daily. Each computer keeps its own file. Offline intervals cannot be filled in later.

For local development, double-click **Start Weather Station.cmd** on Windows. Open [the dashboard](http://127.0.0.1:8732/) on this computer. Leave the terminal open while using it. If the dashboard is already running the launcher opens the existing page.

Choose **☰ → Full screen** to enter full screen. Select a history range and touch or hover over the graph to see individual readings. High and low refer to the selected period, including any time the sensor spent indoors. Gaps of more than three minutes are left blank. The dotted freezing line appears when 32°F falls inside the plot. The sun and moon are decorative day and night indicators using 7 AM and 6 PM Mountain Time.

Choose **Mountain Lodge** or **Vintage Instrument** from the upper-right menu. Your choice is stored in this browser. The barometer uses local station pressure in hPa. Its scale is tailored to Pagosa Springs (750–850 hPa). The numeric reading continues beyond the dial limits even if the pointer reaches the end.

Tap the outdoor temperature, humidity or pressure reading in either theme to switch the history graph. The selected measurement and time range are remembered on this device. Pressure is the station reading in hPa. Tap the graph to inspect a past reading.

Select temperature, humidity or station pressure on either station and tap **Compare** beside the graph title. Gold shows outdoor readings and blue shows indoor readings on a shared scale in °F, % or hPa. Tap the graph to see the nearest pair of readings, the difference between them and which station was higher. Humidity differences are in percentage points. If the other station had no sample within 90 seconds, its reading and the difference show a dash. Compare stays on as you switch measurements, stations, themes and time ranges. Tap **Compare** again to return to the individual graph and daily summaries for the last reading you selected.

Tap either freeze counter and choose 24 hours, 7 days or 30 days. The browser remembers this selection separately from the graph range. The list includes any freeze overlapping the selected rolling period and shows the full observed duration, newest first. Both logs load from disk at startup.

Times are estimates based on temperature samples and the ESP32's elapsed-minute feed. A continuing timer can establish a start before the selected period or bridge a connection gap. Gaps longer than three minutes are counted. Lows reflect only available samples. A plus sign marks a minimum observed duration. Moving the station indoors can end a period just like a natural thaw.

For temperature (°F), humidity (%) and station pressure (hPa), 7d and 30d open daily highs and lows for Mountain Time calendar days including today. Gold marks the high and blue the low. Select a date to see the first time each extreme was recorded. Switch gauges to compare the same date when readings are available. A dash means no readings and an asterisk marks incomplete records. Swipe sideways on smaller screens to see older dates. Tap Trend for the original rolling graph. The graph period and freeze log period are independent.

Each live reading includes today's high (gold H) and low (blue L). The time under each value is the first time the station recorded it since midnight in Mountain Time. These summaries use available readings independently of the selected graph. Dashes mean the current day has no samples yet.

Tap any trend arrow or the trends button beside the update time to choose 1, 3, 6, 12 or 24 hours. The browser remembers one period for all six readings across both themes. Each station uses its own history. The graph range is independent.

Each arrow compares the latest five-minute average with the same five minutes in the selected earlier period. The signed number beside it shows the difference to one decimal place in °F, humidity percentage points, or hPa. A change smaller than 0.5°F, 2 percentage points of relative humidity, or 0.3 hPa is steady (→), even when the number is nonzero. Larger changes, including the threshold itself, show ↑ or ↓. A dash indicates stale or unavailable data, including fewer than three readings in either window.

## Local sensors and deployment

Use Node.js 22 or newer. Run node server.mjs for a Windows development copy. The hub polls /readings on OUTDOOR_HOST (10.0.0.7) and INDOOR_HOST (10.0.0.12) every 15 seconds. It saves one sample per minute per sensor even when the display is closed. Outages leave gaps. No cloud account is required. Preserve both history files when moving the station. Outdoor rows contain timestamp in milliseconds, °F, RH, hPa, freeze minutes and longest minutes. Nulls mark missing fields in imported samples or a clock waiting to sync.

For a new Docker installation, use the archive above to populate app/ beside compose.yaml. Create a data/ directory writable by the configured container user. Set the home server IP in ports, STATION_HOST and the health check, then set both sensor addresses. Run docker compose up -d. Do not overwrite an existing data directory.

The current RoomComfort sketch serves /readings directly and uses WifiSettings.h for Wi-Fi. Adafruit IO is no longer required. The longest freeze is tracked from noon to noon Mountain Time and needs a clock sync after power-up. Other readings and the current freeze timer work while waiting for sync. Rebooting the sensor resets the running timer.
