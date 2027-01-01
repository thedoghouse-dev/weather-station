#!/bin/bash
# Run as the existing Special kiosk user. The installer never issues power or reset commands.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
base="$HOME/.local/share/weather-special"
state="$HOME/.local/state/weather-special"
data="$HOME/weather-station/data"
units="$HOME/.config/systemd/user"
kiosk=weather-dashboard.service
test "$(cat "$HOME/weather-station/releases/edition")" = special
test -s "$state/pair.json"
test -d "$data"
test -f "$units/$kiosk"
grep -Fq -- '--user-data-dir=%h/.config/weather-dashboard ' "$units/$kiosk"
export PYTHONPATH="$base/deps/usr/lib/python3/dist-packages"
python3 -B - <<'PY'
import bleak, cryptography, dbus, json, urllib.request
with urllib.request.urlopen('http://127.0.0.1:8732/api/weather',timeout=10) as response:
    if json.load(response).get('edition')!='special':
        raise SystemExit('Special Edition required')
PY
mkdir -p "$base/wifi" "$units/$kiosk.d"
backup=$(mktemp -d "$base/previous-XXXXXXXX")
cp -a "$base/wifi" "$backup/"
service=weather-special-controls.service
override="$units/$kiosk.d/controls.conf"
for f in "$units/$service" "$override" "$data/.special-controls" "$state/wifi-complete"; do
  if test -f "$f"; then cp -p "$f" "$backup/"; fi
done
echo "Restore directory $backup"
cp index.html wifi.js wifi.css setup.py pairing.py factory.py special.py startup.html startup.css startup.js "$base/wifi/"
cat > "$units/$service" <<'EOF'
[Unit]
Description=Special Edition local touchscreen controls
[Service]
Environment=PYTHONPATH=%h/.local/share/weather-special/deps/usr/lib/python3/dist-packages
ExecStart=/usr/bin/python3 -B %h/.local/share/weather-special/wifi/special.py
Restart=on-failure
RestartSec=4
NoNewPrivileges=true
UMask=0077
EOF
systemctl --user daemon-reload
systemctl --user restart "$service"
curl -fs --retry 6 --retry-connrefused --retry-delay 1 -o /dev/null http://127.0.0.1:8734/ready
curl -fs http://127.0.0.1:8734/reset | grep -q 'Special Edition'
systemctl --user is-active "$service"
# Only skip first boot when adding controls to an already connected installation.
if ! test -f "$data/.special-controls"; then
  python3 -B -c 'import setup,sys; sys.exit(0 if setup.Radio().connected() else 1)' && touch "$state/wifi-complete"
fi
cat > "$override" <<'EOF'
[Unit]
Wants=weather-special-controls.service
After=weather-special-controls.service
[Service]
ExecStartPre=
ExecStartPre=/usr/bin/curl -fs --retry 5 --retry-connrefused --retry-delay 1 -o /dev/null http://127.0.0.1:8734/ready
ExecStart=
ExecStart=/usr/bin/chromium --ozone-platform=wayland --user-data-dir=%h/.config/weather-dashboard --no-first-run --no-default-browser-check --noerrdialogs --disable-session-crashed-bubble --password-store=basic --disable-save-password-bubble --kiosk http://127.0.0.1:8734/
EOF
systemctl --user daemon-reload
touch "$data/.special-controls"
echo "Helper ready. Activate the matching dashboard release and restart the kiosk browser."
