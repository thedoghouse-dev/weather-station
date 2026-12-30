"""Optional Linux backup worker. See BACKUPS.md for setup and drive pairing."""
import json, re
from io import BytesIO
import os, time, sqlite3, shutil, tempfile, subprocess, tarfile, hashlib, fcntl, sys
from pathlib import Path

os.umask(0o077)
base = Path(__file__).resolve().parent
os.chdir(base)
lock = open('.lock','a')
try:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(0)
data = Path.home()/'weather-station/data'
network = Path('config').is_file()
default = 'network' if network else 'disabled'

def selection():
    try:
        settings = json.loads((data/'devices.json').read_text())
    except FileNotFoundError:
        return default
    mode = settings.get('backupMode', default)
    if mode not in ('disabled', 'usb', 'network'):
        raise ValueError('Unknown backup mode')
    return mode

mode = selection()
suffix = '-usb' if mode == 'usb' else ''
queue = base/('pending'+suffix)
last = base/('last-created'+suffix)
receipt = base/('last-delivered'+suffix)
queue.mkdir(exist_ok=True)

def pending():
    return sorted(queue.glob('station-*.tar.gz'))
def fingerprint():
    return {p:(s.st_ino,s.st_size,s.st_mtime_ns) for p in data.rglob('*')
            if p.is_file() and not p.name.endswith(('.sqlite-shm','.sqlite-wal','.sqlite-journal'))
            for s in [p.stat()]}
def snapshot():
    if shutil.disk_usage('.').free < 2*1024**3 or sum(p.stat().st_size for p in base.glob('pending*/station-*.tar.gz')) >= 2*1024**3:
        raise RuntimeError('queue or disk limit')
    if not data.is_dir():
        raise RuntimeError('Station data missing')
    name = time.strftime('station-%Y%m%dT%H%M%SZ.tar.gz',time.gmtime())
    for i in range(5):
        with tempfile.TemporaryDirectory(dir='.') as work:
            dest = Path(work)/'data'
            before = fingerprint()
            for db in ['station-photos.sqlite','temperature-history.sqlite']:
                if data/db not in before:
                    raise RuntimeError('missing '+db)
            for src in before:
                out = dest/src.relative_to(data)
                out.parent.mkdir(parents=True,exist_ok=True)
                if src.suffix == '.sqlite':
                    a = sqlite3.connect(src.as_uri()+'?mode=ro',uri=True)
                    b = sqlite3.connect(out)
                    try:
                        a.backup(b)
                        if b.execute('pragma integrity_check').fetchall()!=[('ok',)] or b.execute('pragma foreign_key_check').fetchone():
                            raise RuntimeError('invalid database')
                    finally:
                        b.close()
                        a.close()
                else:
                    shutil.copy2(src,out)
            if before != fingerprint():
                time.sleep(1)
                continue
            tmp = Path(work)/name
            with tarfile.open(tmp,'w:gz',compresslevel=4) as archive:
                archive.add(dest,arcname='data')
            with tmp.open('rb') as f:
                os.fsync(f.fileno())
            tmp.rename(queue/name)
            last.write_text(name)
            return
    raise RuntimeError('data changing during snapshot')
def usb_mounts(devices, usb=False):
    for dev in devices:
        connected = usb or dev.get('tran') == 'usb'
        if connected and dev.get('uuid') and dev['type'] in ('disk','part'):
            for mount in dev.get('mountpoints') or []:
                if mount and mount != '/':
                    yield Path(mount), dev['uuid'], dev['maj:min']
        yield from usb_mounts(dev.get('children', []), connected)


def usb_directory():
    result = subprocess.check_output(
        ['lsblk','-J','-p','-o','NAME,TRAN,TYPE,UUID,MOUNTPOINTS,MAJ:MIN'], timeout=10)
    pin = base/'usb-uuid'
    expected = pin.read_text().strip() if pin.exists() else None
    candidates = []
    for mount, uuid, number in usb_mounts(json.loads(result)['blockdevices']):
        folder = mount/'WeatherStationBackups'
        if (expected is None or expected == uuid) and folder.is_dir() and not folder.is_symlink():
            candidates.append((folder, uuid, number))
    if len(candidates) != 1:
        raise RuntimeError('Connect one designated USB drive')
    folder, uuid, number = candidates[0]
    # Hold the mounted directory open. Never fall through to the SD card after removal.
    fd = os.open(folder, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        dev = os.fstat(fd).st_dev
        if f'{os.major(dev)}:{os.minor(dev)}' != number or dev == base.stat().st_dev:
            raise RuntimeError('USB mount mismatch')
        if expected is None:
            with pin.open('x') as f:
                f.write(uuid)
        return fd
    except BaseException:
        os.close(fd)
        raise


def copy_usb(path, digest, fd):
    name = path.name
    def verify():
        with os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd),'rb') as f:
            if hashlib.file_digest(f,'sha256').hexdigest() != digest:
                raise RuntimeError('USB checksum mismatch or name conflict')
    def put(dest, source):
        tmp = '.'+dest+'.partial'
        # Recover a partial transfer from an interrupted run.
        try:
            os.unlink(tmp, dir_fd=fd)
        except FileNotFoundError:
            pass
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
        with os.fdopen(os.open(tmp, flags, 0o600, dir_fd=fd),'wb') as f:
            shutil.copyfileobj(source, f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, dest, src_dir_fd=fd, dst_dir_fd=fd)
    try:
        verify()
    except FileNotFoundError:
        with path.open('rb') as source:
            put(name, source)
        verify()
    put(name+'.sha256', BytesIO((digest+'  '+name+'\n').encode()))
    files = sorted(x for x in os.listdir(fd) if re.fullmatch(r'station-\d{8}T\d{6}Z\.tar\.gz',x))
    for old in files[:-120]:
        if old != name:
            os.unlink(old, dir_fd=fd)
            try:
                os.unlink(old+'.sha256', dir_fd=fd)
            except FileNotFoundError:
                pass
    os.fsync(fd)


def deliver_network(path, digest):
    if not network:
        raise RuntimeError('Network destination not configured')
    with path.open('rb') as f:
        r = subprocess.run(['ssh','-F',str(base/'config'),'backup',path.name,digest],
                           stdin=f,capture_output=True,timeout=180)
    if r.returncode or r.stdout.strip()!=digest.encode():
        raise RuntimeError(r.stderr.decode(errors='replace')[:250] or 'receipt missing')


def deliver(path):
    with path.open('rb') as f:
        digest = hashlib.file_digest(f,'sha256').hexdigest()
    if mode == 'usb':
        fd = usb_directory()
        try:
            copy_usb(path, digest, fd)
        finally:
            os.close(fd)
    elif mode == 'network':
        deliver_network(path, digest)
    else:
        raise RuntimeError('Backups disabled')
    receipt.write_text(path.name+' '+digest)
    path.unlink()


errors=[]
try:
    if mode != 'disabled' and (not last.exists() or time.time()-last.stat().st_mtime >= 21540):
        snapshot()
except Exception as e:
    errors.append('snapshot '+str(e))
for path in (pending()[:16] if mode != 'disabled' else []):
    if selection() != mode:
        break
    try:
        deliver(path)
    except Exception as e:
        errors.append('delivery '+str(e))
        break
status = time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())+' pending='+str(len(pending()))+' '+' '.join(errors)
Path('status').write_text(status+'\n')
# Publish only aggregate status outside the data snapshot.
report = dict(mode=mode, networkConfigured=network, deliveryFailed=any(error.startswith('delivery ') for error in errors),
              checked=int(time.time()*1000), queued=len(pending()),
              delivered=receipt.stat().st_mtime_ns//1000000 if receipt.exists() else None,
              snapshotFailed=any(error.startswith('snapshot ') for error in errors))
target = Path.home()/'weather-station/releases/backup-status.json'
temp = target.with_suffix('.tmp')
temp.write_text(json.dumps(report))
temp.replace(target)
if errors:
    sys.exit(status)
print(status)
