"""Linux smoke test with a separate temporary filesystem standing in for USB."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile

with tempfile.TemporaryDirectory(dir=Path.home()) as home, tempfile.TemporaryDirectory(dir='/dev/shm') as mount:
    root = Path(home)
    base = root/'worker'
    data = root/'weather-station/data'
    releases = data.parent/'releases'
    drive = Path(mount)/'WeatherStationBackups'
    for folder in [base, data, releases, drive]:
        folder.mkdir(parents=True)
    script = base/'backup.py'
    shutil.copyfile(Path(__file__).with_name('backup.py'),script)
    for name in ['temperature-history','station-photos']:
        with sqlite3.connect(data/(name+'.sqlite')) as db:
            db.execute('create table sample (t integer)')
    fake = base/'lsblk'
    fake.write_text('#!/bin/sh\ncat devices\n')
    fake.chmod(0o700)
    dev = drive.stat().st_dev

    def run(mode, uuid=None, success=True, transport='usb'):
        device = dict(type='part', uuid=uuid, mountpoints=[mount],
                      **{'maj:min':f'{os.major(dev)}:{os.minor(dev)}'})
        (base/'devices').write_text(json.dumps(dict(blockdevices=[
            dict(type='disk', tran=transport, children=[device])])))
        (data/'devices.json').write_text(json.dumps(dict(backupMode=mode) if mode else {}))
        result = subprocess.run([sys.executable,str(script)],capture_output=True,
            env=dict(os.environ,HOME=home,PATH=str(base)+':/usr/bin:/bin'))
        assert (result.returncode == 0) == success, result
        return json.loads((releases/'backup-status.json').read_text())

    assert run(None)['mode']=='disabled'
    assert run('usb',success=False)['queued']==1
    assert run('usb','one',False,'sata')['queued']==1
    assert run('disabled','one')['mode']=='disabled'
    assert not list(drive.iterdir())
    assert run('usb','one')['queued']==0
    archive, = drive.glob('*.tar.gz')
    assert hashlib.sha256(archive.read_bytes()).hexdigest()==Path(str(archive)+'.sha256').read_text().split()[0]
    (base/'last-created-usb').unlink()
    import time
    time.sleep(1.1)
    assert run('usb','two',False)['queued']==1
    assert run('usb','one')['queued']==0
    assert len(list(drive.glob('*.tar.gz')))==2
    (base/'config').touch()
    (base/'last-created').touch()
    assert run(None)['mode']=='network'
    assert run('network')['delivered'] is None
    assert run('usb','one')['delivered']
    print('PASS disabled, queued, non-USB rejected, pairing, checksum, wrong drive, reconnect and independent network defaults')
