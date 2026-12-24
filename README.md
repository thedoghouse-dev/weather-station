# Weather Station

Two ESP32 boards measure temperature, relative humidity and station pressure. The outdoor board also tracks freezing conditions. The home server collects readings directly over Wi-Fi and keeps 30 days of history. The Windows PC can stay off.

## Open the dashboard

- **At home** — [Weather Station](http://10.0.0.11:8732/)
- **Away from home** — connect Tailscale on your phone and use your home-screen shortcut or [the private dashboard](http://weather-station/) with MagicDNS.

Tap **☰** in the upper right to choose Mountain Lodge, Vintage Instruments or Data View, or enter full screen. **About** shows the version, changelog and update controls. A green dot means an update is available. Read **What’s new** before confirming installation.

Tap a reading to see its graph. Use **Compare** to see both stations together. Tap a difference to see how the gap changed, or a freeze counter to see past freezes.

## Data View

Tap a temperature, relative humidity or station pressure reading to graph that sensor. The Today table follows the selected sensor. It shows daily lows and highs with their times in Mountain Time. The line graph summarizes the selected time range with a low, high, sample mean and reading count (n). On phones it appears below the live readings. Scroll the sensor list if more rows are available.

For the original pair, use Compare for both lines or tap a Difference value for indoor minus outdoor. Humidity differences are in percentage points. The trend button controls the time interval for the changes under the two original sensors’ readings.

## Name or add sensors

Open **☰ → Settings** to rename the original sensors and choose **Save changes**. Names are shared across screens and can take about 15 seconds to refresh elsewhere. Each sensor keeps its history. The original outdoor board still tracks freezes, and Compare still uses the original pair.

Use **Add sensor** for an always-on Wi-Fi board with a reserved local IPv4 address on the same /24 network as the outdoor sensor. Enter a unique name and the address alone. The board must serve numeric `f`, `rh` and `hpa` fields as JSON at `/readings` over HTTP. After saving, open **☰ → More sensors** and tap a measurement to see its history. Edit the address of an existing entry to keep its history. Removing an entry stops collection and retains the file. Adding it again starts a new log.

## Continue the project

[AGENTS.md](AGENTS.md) directs Codex to read the [project handoff](PROJECT_CONTEXT.md), private notes when available and [task tracker](TASKS.md) at the start of every task. Documentation-only pushes do not create dashboard releases.

| Task | Where to start |
| --- | --- |
| Program the indoor sensor | [IndoorWeather.ino](IndoorWeather/IndoorWeather.ino) |
| Program the outdoor sensor | [RoomComfort.ino](RoomComfort/RoomComfort.ino) |
| Set up Arduino and Wi-Fi | [Repository guide](.github/README.md) |
| Edit the dashboard | [HTML](MountainLodge/public/index.html), [CSS](MountainLodge/public/style.css), [JavaScript](MountainLodge/public/app.js) |
| Maintain the home server | [Deployment and dashboard guide](MountainLodge/README.md) |

## Run a development copy

Use Node.js 22 or newer. In PowerShell, run these commands only when testing a local copy.

```powershell
Set-Location -LiteralPath 'D:\dev\Weather Station'
node MountainLodge/server.mjs --open
```

Open [localhost](http://127.0.0.1:8732/) and leave the terminal open. Press **Ctrl+C** to stop it. The local copy has separate history. Use the home server for normal viewing.

Local installation details belong in the ignored PROJECT_LOCAL.md file. The [GitHub repository](https://github.com/thedoghouse-dev/weather-station) uses [its own README](.github/README.md). Keep credentials and sensor logs private.
