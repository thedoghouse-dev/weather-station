#!/bin/bash
set -eu
cd "$(dirname "$0")"
test "$(id -u)" = 1000
test "$(uname -m)" = aarch64
test -f compose.yaml
test ! -e data
test ! -e ~/.config/systemd/user/weather-standard.service
test ! -e ~/.config/autostart/weather-standard.desktop
if ss -ltnH 'sport = :8732' | grep -q .; then echo 'Port occupied'; exit 1; fi
sudo -v
sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-remove docker.io docker-compose chromium curl python3-dbus python3-bleak python3-cryptography avahi-daemon libnss-mdns
command -v chromium
command -v curl
sudo -n systemctl enable --now docker
sudo -n docker compose version
mkdir -m 700 data releases
sudo -n docker compose up -d --wait --wait-timeout 100
sudo -n docker compose ps
python3 - <<'PY'
import json, urllib.request
def get(endpoint):
    with urllib.request.urlopen('http://127.0.0.1:8732/api/'+endpoint,timeout=5) as response:
        return json.load(response)
w=get('weather')
assert w['edition']=='standard' and w['revision']==open('REVISION').read().strip()
assert w['updateInfo']['channel']=='stable' and w.get('canInstall') and not w['settings'].get('location')
assert len(w['settings']['devices'])==2
assert not get('indoor').get('time')
assert not ((w.get('values') or {}).get('temperature') or {}).get('time')
print('Clean local dashboard verified')
PY
mkdir -p ~/.config/systemd/user ~/.config/autostart
cat > ~/.config/systemd/user/weather-standard.service <<'EOF'
[Unit]
Description=Standard Edition weather display
[Service]
Environment=WAYLAND_DISPLAY=wayland-0
ExecStartPre=/usr/bin/curl -fs -o /dev/null --max-time 5 http://127.0.0.1:8732/
ExecStart=/usr/bin/chromium --ozone-platform=wayland --user-data-dir=%h/.config/weather-standard-browser --no-first-run --no-default-browser-check --noerrdialogs --disable-session-crashed-bubble --password-store=basic --disable-save-password-bubble --kiosk http://127.0.0.1:8732/
Restart=on-failure
RestartSec=8
EOF
cat > ~/.config/autostart/weather-standard.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=Standard Edition weather display
Exec=/usr/bin/systemctl --user start weather-standard.service
EOF
systemctl --user daemon-reload
bash wifi/enable.sh
echo 'Standard kiosk started'
