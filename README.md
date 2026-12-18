# Weather Station

Two ESP32 boards measure temperature, relative humidity and station pressure. The outdoor board also tracks freezing conditions. The home server collects readings directly over Wi-Fi and keeps 30 days of history. The Windows PC can stay off.

## Open the dashboard

- **At home** — [Weather Station](http://10.0.0.11:8732/)
- **Away from home** — connect Tailscale on your phone and use your home-screen shortcut or [the private dashboard](http://weather-station/) with MagicDNS.

Tap **☰** in the upper right to choose Mountain Lodge or Vintage Instrument, switch between Simple and Detailed views, or enter full screen. **About** shows the version, changelog and update controls. A green dot means an update is available. Read **What’s new** before confirming installation.

Tap a reading to see its graph. Use **Compare** to see both stations together. Tap a difference to see how the gap changed, or a freeze counter to see past freezes.

## Continue the project

Start a new chat in the **Weather Station** project and ask it to read [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md). That file covers wiring, deployment, release steps and future plans.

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
