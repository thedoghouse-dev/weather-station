#!/bin/bash
# Run from a new, unpacked Standard bundle with the existing installation as $1.
set -euo pipefail
bundle=$(cd "$(dirname "$0")" && pwd)
cd "${1:?Supply the current Standard installation directory}"
test "$PWD" != "$bundle"
test -d data && test -d app && test -f REVISION && test -f compose.yaml
grep -qx 'name: weather-standard' compose.yaml
grep -qx '      STATION_EDITION: standard' "$bundle/compose.yaml"
sudo -v
sudo -n docker compose -f "$bundle/compose.yaml" config --quiet
mkdir -p -m 700 releases
test -w releases
backup=$(mktemp -d ./previous-XXXXXXXX)
cp -a app compose.yaml REVISION "$backup/"
deploy() {
  cp -a "$1/app" ./app-next || return 1
  mv app "$backup/replaced-$2" || return 1
  mv app-next app || return 1
  cp "$1/compose.yaml" "$1/REVISION" . || return 1
  sudo -n docker compose --ansi never up -d --force-recreate --wait --wait-timeout 100 dashboard
}
verify() {
  python3 - <<'PY'
from pathlib import Path
import urllib.request, json
def get(path):
    return urllib.request.urlopen('http://127.0.0.1:8732/'+path,timeout=8).read()
w=json.loads(get('api/weather'))
assert w['edition']=='standard' and w['features']==dict(agenda=False,networkBackup=False,releaseChecks=True)
assert w['revision']==Path('REVISION').read_text().strip()
assert w['updateInfo']['channel']=='stable' and w['canInstall']
assert not w['settings']['configError'] and w['storageOK']
assert json.loads(get('api/indoor'))['storageOK']
for name in ('index.html','style.css','app.js','range.png'):
    assert get('' if name=='index.html' else name)==Path('app/public',name).read_bytes()
print('Verified Standard Edition',w['updateInfo']['version'],w['revision'])
PY
}
test ! -e app-next
if test -e releases/active.json; then
  mv releases/active.json "$backup/active.json"
fi
if ! deploy "$bundle" new || ! verify; then
  echo 'Upgrade failed. Restoring previous software.'
  if test -d app-next; then mv app-next "$backup/incomplete"; fi
  if ! test -d app; then mkdir app; fi
  if test -f "$backup/active.json"; then cp "$backup/active.json" releases/active.json; fi
  deploy "$backup" rollback
  systemctl --user restart weather-standard.service
  exit 1
fi
systemctl --user restart weather-standard.service
sleep 6
systemctl --user is-active weather-standard.service
sudo -n docker compose ps
