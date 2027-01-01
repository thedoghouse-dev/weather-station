#!/bin/bash
# Install only into the current user's Standard Edition kiosk.
set -euo pipefail
cd "$(dirname "$0")"
python3 -c 'import dbus'
python3 - <<'PY'
import json, urllib.request
if json.load(urllib.request.urlopen('http://127.0.0.1:8732/api/weather',timeout=10)).get('edition') != 'standard':
    raise SystemExit('Standard Edition required')
PY
units="$HOME/.config/systemd/user"
kiosk=weather-standard.service
test -f "$units/$kiosk"
dest="$HOME/.local/share/weather-standard/wifi"
override="$units/$kiosk.d/wifi.conf"
mkdir -p "$dest" "$(dirname "$override")"
backup=$(mktemp -d "$HOME/.local/share/weather-standard/previous-XXXXXXXX")
cp -a "$dest" "$backup/wifi"
if test -f "$override"; then cp "$override" "$backup/wifi.conf"; fi
if test -f "$units/weather-wifi.service"; then cp "$units/weather-wifi.service" "$backup/"; fi
restore() {
  trap - ERR
  if test -f "$backup/wifi.conf"; then
    cp -a "$backup/wifi/." "$dest/"
    cp "$backup/wifi.conf" "$override"
    cp "$backup/weather-wifi.service" "$units/"
  else
    mv "$override" "$backup/failed.conf" 2>/dev/null || true
  fi
  systemctl --user daemon-reload
  systemctl --user stop weather-wifi.service || true
  systemctl --user restart "$kiosk"
  exit 1
}
trap restore ERR
cp index.html wifi.js wifi.css setup.py pairing.py factory.py "$dest/"
cat > "$units/weather-wifi.service" <<'EOF'
[Unit]
Description=Standard Edition local Wi-Fi setup
[Service]
ExecStart=/usr/bin/python3 -B %h/.local/share/weather-standard/wifi/setup.py
Restart=on-failure
RestartSec=4
NoNewPrivileges=true
UMask=0077
EOF
cat > "$override" <<'EOF'
[Unit]
Wants=weather-wifi.service
After=weather-wifi.service
[Service]
ExecStartPre=/usr/bin/curl -fs --retry 5 --retry-connrefused --retry-delay 1 -o /dev/null http://127.0.0.1:8734/ready
ExecStart=
ExecStart=/usr/bin/chromium --ozone-platform=wayland --user-data-dir=%h/.config/weather-standard-browser --no-first-run --no-default-browser-check --noerrdialogs --disable-session-crashed-bubble --password-store=basic --disable-save-password-bubble --kiosk http://127.0.0.1:8734/
EOF
systemctl --user daemon-reload
systemctl --user restart weather-wifi.service
curl -fs --retry 5 --retry-connrefused --retry-delay 1 -o /dev/null http://127.0.0.1:8734/ready
python3 - <<'PY'
import urllib.request, json
base='http://127.0.0.1:8734'
req=urllib.request.Request(base+'/scan',data=b'{}',headers={'Origin':base,'Content-Type':'application/json','X-Station-Setup':'1'})
scan=json.load(urllib.request.urlopen(req,timeout=20))
if 'networks' not in scan:
    raise SystemExit('Scan unavailable')
print('Nearby networks',len(scan['networks']),'active connection',bool(scan.get('current')))
PY
systemctl --user restart "$kiosk"
sleep 6
systemctl --user is-active "$kiosk"
systemctl --user is-active weather-wifi.service
echo 'Wi-Fi setup installed'
