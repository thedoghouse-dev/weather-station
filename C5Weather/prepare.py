"""Stage two USB builds under ignored build/. Never copy WifiSettings.h."""
from pathlib import Path
import json
import secrets
import shutil
import sys
import uuid
import re

root = Path(__file__).resolve().parent
out = root/'build'/'paired'
out.mkdir(parents=True, exist_ok=True, mode=0o700)
dest = out/'pair.json'
if not dest.exists():
    macs = [m.lower() for m in sys.argv[1:]]
    if len(macs)!=2 or len(set(macs))!=2 or not all(re.fullmatch(r'(?:[0-9a-f]{2}:){5}[0-9a-f]{2}', m) for m in macs):
        sys.exit('Supply indoor and outdoor Wi-Fi MACs for first staging')
    with dest.open('x') as f:
        json.dump({role:dict(key=secrets.token_hex(32),service=str(uuid.uuid4()),mac=mac,
                             name='station-'+secrets.token_hex(6))
                   for role,mac in zip(('indoor','outdoor'),macs)}, f)
dest.chmod(0o600)
for role, info in json.loads(dest.read_text()).items():
    assert role in ('indoor','outdoor')
    sketch = out/role/'C5Weather'
    sketch.mkdir(parents=True, exist_ok=True)
    source = '#define C5_PAIRED\n' + ('#define C5_OUTDOOR\n' if role=='outdoor' else '')
    (sketch/'C5Weather.ino').write_text(source+(root/'C5Weather.ino').read_text())
    shutil.copyfile(root/'Pairing.h',sketch/'Pairing.h')
    key = ','.join(map(str,bytes.fromhex(info['key'])))
    (sketch/'PairSettings.h').write_text(
        f'constexpr uint8_t PAIR_KEY[] = {{{key}}};\n'
        f'constexpr char PAIR_SERVICE[] = "{info["service"]}";\n'
        f'constexpr char PAIR_NAME[] = "{info["name"]}";\n')
