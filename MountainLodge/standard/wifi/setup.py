"""Loopback-only first boot for the Standard desktop. No network credentials in files or logs here."""
import json
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ADDRESS = '127.0.0.1:8734'
ORIGIN = 'http://' + ADDRESS
DASHBOARD = 'http://127.0.0.1:8732/'
POWER_ROUTES = ('/power/prepare', '/power/confirm')
NM = 'org.freedesktop.NetworkManager'
MANAGER = '/org/freedesktop/NetworkManager'
DEVICE = NM + '.Device'
WIFI = DEVICE + '.Wireless'
ACTIVE = NM + '.Connection.Active'
PROFILE = NM + '.Settings.Connection'
WIRELESS = '802-11-wireless'
SECURITY = WIRELESS + '-security'


def security(ap):
    flags = ap['RsnFlags']
    if flags & 0x100:
        return 'WPA2'
    if flags & 0x400:
        return 'WPA3'
    if not (flags or ap['WpaFlags'] or ap['Flags'] & 1):
        return 'Open'
    return 'Unsupported'


def valid_password(kind, password):
    if not isinstance(password, str):
        return False
    if kind == 'Open':
        return password == ''
    if kind not in ('WPA2', 'WPA3') or not password.isascii() or not password.isprintable():
        return False
    return (1 if kind == 'WPA3' else 8) <= len(password) <= 63 or (
        kind == 'WPA2' and len(password) == 64 and all(c in '0123456789abcdefABCDEF' for c in password))


class Radio:
    def __init__(self):
        import dbus
        self.dbus = dbus
        self.bus = dbus.SystemBus()
        self.manager = self.interface(MANAGER, NM)

    @property
    def device(self):
        return self.manager.GetDeviceByIpIface('wlan0')

    def interface(self, path, name):
        return self.dbus.Interface(self.bus.get_object(NM, path, introspect=False), name)

    def prop(self, path, interface, key):
        return self.interface(path, 'org.freedesktop.DBus.Properties').Get(interface, key)

    def connected(self):
        if self.prop(self.device, DEVICE, 'State') != 100:
            return None
        ap = self.prop(self.device, WIFI, 'ActiveAccessPoint')
        if ap != '/':
            return bytes(self.prop(ap, NM+'.AccessPoint', 'Ssid')).decode('utf-8', 'replace')

    def reset_profiles(self):
        if self.manager.GetPermissions().get(NM+'.settings.modify.system') != 'yes':
            raise RuntimeError('Wi-Fi management unavailable')
        profiles = []
        settings = self.interface(MANAGER+'/Settings', NM+'.Settings')
        for path in settings.ListConnections():
            profile = self.interface(path, PROFILE)
            record = profile.GetSettings()['connection']
            if record['type'] == WIRELESS and record.get('interface-name','wlan0') == 'wlan0':
                profiles.append(profile)
        return profiles

    def scan(self):
        if not self.prop(MANAGER, NM, 'WirelessEnabled'):
            raise RuntimeError('Wi-Fi is off')
        wifi = self.interface(self.device, WIFI)
        stamp = self.prop(self.device, WIFI, 'LastScan')
        try:
            wifi.RequestScan(self.dbus.Dictionary({}, signature='sv'))
            for _ in range(25):
                time.sleep(.2)
                if self.prop(self.device, WIFI, 'LastScan') != stamp:
                    break
        except self.dbus.DBusException:
            # NetworkManager may already be scanning or rate-limit repeat scans.
            pass
        best = {}
        for path in wifi.GetAllAccessPoints():
            try:
                ap = self.interface(path, 'org.freedesktop.DBus.Properties').GetAll(NM+'.AccessPoint')
                name = bytes(ap['Ssid']).decode('utf-8')
            except (UnicodeError, self.dbus.DBusException):
                continue
            if not name or not name.isprintable():
                continue
            kind = security(ap)
            strength = int(ap['Strength'])
            key = (name, kind)
            if key not in best or best[key]['strength'] < strength:
                best[key] = dict(name=name, kind=kind, strength=strength, path=path)
        return sorted(best.values(), key=lambda ap: -ap['strength'])[:80]

    def join(self, ap, password):
        dbus = self.dbus
        previous = self.prop(self.device, DEVICE, 'ActiveConnection')
        old = self.prop(previous, ACTIVE, 'Connection') if previous != '/' else None
        name, kind = ap['name'], ap['kind']
        info = self.interface(ap['path'], 'org.freedesktop.DBus.Properties').GetAll(NM+'.AccessPoint')
        if bytes(info['Ssid']) != name.encode() or security(info) != kind:
            return False
        settings = {'connection': {'type': WIRELESS, 'id': name, 'autoconnect': dbus.Boolean(False)},
                    WIRELESS: {'ssid': dbus.ByteArray(name.encode()), 'mode': 'infrastructure'}}
        if kind != 'Open':
            settings[SECURITY] = {'key-mgmt': 'sae' if kind == 'WPA3' else 'wpa-psk', 'psk': password}
        profile = None
        saved = False
        try:
            path, active, _ = self.manager.AddAndActivateConnection2(
                dbus.Dictionary(settings, signature='sa{sv}'), dbus.ObjectPath(self.device),
                dbus.ObjectPath(ap['path']), dbus.Dictionary({'persist':'memory'}, signature='sv'))
            profile = self.interface(path, PROFILE)
            for _ in range(50):
                time.sleep(1)
                state = self.prop(active, ACTIVE, 'State')
                if state == 2 and self.connected() == name:
                    complete = profile.GetSettings()
                    complete['connection']['autoconnect'] = dbus.Boolean(True)
                    if kind != 'Open':
                        complete[SECURITY]['psk'] = password
                    profile.Update(complete)
                    saved = True
                    return True
                if state in (3, 4):
                    break
            return False
        finally:
            if not saved:
                try:
                    if profile is not None:
                        profile.Delete()
                finally:
                    if old and self.prop(self.device, DEVICE, 'ActiveConnection') != previous:
                        self.manager.ActivateConnection(dbus.ObjectPath(old), dbus.ObjectPath(self.device), dbus.ObjectPath('/'))


class Power:
    """Only the local dashboard can request a short-lived, single-use confirmation."""
    def __init__(self, manager):
        self.manager = manager
        self.lock = threading.Lock()
        self.pending = None
        self.blocked_until = 0

    def action(self, route, body):
        with self.lock:
            action = body.get('action')
            if action not in ('restart', 'shutdown') or time.monotonic() < self.blocked_until:
                return {'accepted': False}
            if route == '/power/prepare':
                allowed = self.manager.CanReboot() if action == 'restart' else self.manager.CanPowerOff()
                if allowed != 'yes':
                    return {'accepted': False}
                token = secrets.token_urlsafe(32)
                self.pending = (action, token, time.monotonic()+30)
                return {'token': token}
            pending, self.pending = self.pending, None
            if (route != '/power/confirm' or not pending or action != pending[0]
                    or time.monotonic() >= pending[2] or body.get('token') != pending[1]):
                return {'accepted': False}
            if action == 'restart':
                self.manager.Reboot(False)
            else:
                self.manager.PowerOff(False)
            self.blocked_until = time.monotonic()+60
            return {'accepted': True}


class Setup:
    def __init__(self, radio, marker, pair=None):
        self.radio, self.marker = radio, marker
        self.pair = pair
        self.retry = None
        self.choices = {}
        self.lock = threading.Lock()

    def expire_retry(self):
        with self.lock:
            if self.retry and time.monotonic() >= self.retry[2]:
                self.retry = None

    def action(self, route, body):
        with self.lock:
            if route == '/scan':
                aps = self.radio.scan()
                self.choices = {secrets.token_urlsafe(16): ap for ap in aps}
                return dict(current=self.radio.connected(), paired=bool(self.pair), networks=[
                    dict(id=key, name=ap['name'], strength=ap['strength'], kind=ap['kind'])
                    for key, ap in self.choices.items()])
            if route == '/join':
                if self.pair and self.pair.status()['busy']:
                    return dict(error='Wait for sensor setup to finish.')
                ap = self.choices.pop(body.get('id'), None)
                password = body.get('password')
                if not ap or not valid_password(ap['kind'], password):
                    return dict(error='Check the password or scan again.')
                if self.pair and (ap['kind']=='Open' or len(password)>63):
                    return dict(error='Choose a secured network with a password up to 63 characters.')
                if not self.radio.join(ap, password):
                    return dict(error='Could not connect. Check the password and try again.')
                if self.pair:
                    self.marker.unlink(missing_ok=True)
                    self.retry = (ap['name'], password, time.monotonic()+900)
                    timer = threading.Timer(900, self.expire_retry)
                    timer.daemon = True
                    timer.start()
                    self.pair.start(ap['name'], password)
                return dict(current=ap['name'], paired=bool(self.pair))
            if self.pair and route in ('/sensors','/retry'):
                status = self.pair.status()
                if all(status['sensors'].values()) or (self.retry and time.monotonic() >= self.retry[2]):
                    self.retry = None
                if route == '/retry' and not status['busy']:
                    if not self.retry or self.radio.connected() != self.retry[0]:
                        return dict(error='Select your network again to reconnect the sensors.')
                    self.pair.start(*self.retry[:2], retry=True)
                    return self.pair.status()
                return status
            if route == '/finish':
                if self.pair and not all(self.pair.status()['sensors'].values()):
                    return dict(error='Choose your network to connect the sensors.')
                if not self.radio.connected():
                    return dict(error='Connection lost. Scan again to reconnect.')
                self.marker.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                self.marker.touch(mode=0o600)
                self.choices.clear()
                self.retry = None
                return dict(done=True)
            return dict(error='Unknown request.')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, data=b'', mime='text/plain', status=200):
        self.send_response(status)
        if self.power_origin():
            self.send_header('Access-Control-Allow-Origin', DASHBOARD.rstrip('/'))
            self.send_header('Access-Control-Allow-Methods', 'POST')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Station-Power')
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; form-action 'none'; object-src 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.headers.get('Host') != ADDRESS:
            return self.reply(status=403)
        if self.path in ('/', '/network','/reset'):
            setup = self.server.setup
            if self.path == '/' and setup.marker.exists():
                try:
                    for _ in range(10):
                        with setup.lock:
                            connected = setup.radio.connected()
                        if connected:
                            self.send_response(302)
                            self.send_header('Location', DASHBOARD)
                            self.send_header('Cache-Control','no-store')
                            self.end_headers()
                            return
                        time.sleep(1)
                except Exception:
                    pass
            return self.reply((ROOT/'index.html').read_bytes(), 'text/html; charset=utf-8')
        if self.path == '/ready':
            return self.reply(b'ready')
        if self.path in ('/wifi.css','/wifi.js'):
            return self.reply((ROOT/self.path[1:]).read_bytes(),
                              'text/css' if self.path.endswith('css') else 'text/javascript; charset=utf-8')
        return self.reply(status=404)

    def power_origin(self):
        return (self.path in POWER_ROUTES and self.headers.get('Host') == ADDRESS
                and self.headers.get('Origin') == DASHBOARD.rstrip('/'))

    def do_OPTIONS(self):
        if self.power_origin() and self.headers.get('Access-Control-Request-Method') == 'POST':
            return self.reply(status=204)
        return self.reply(status=403)

    def do_POST(self):
        power = self.path in POWER_ROUTES
        if (self.headers.get('Host') != ADDRESS
                or (not self.power_origin() if power else self.headers.get('Origin') != ORIGIN)
                or self.headers.get('X-Station-Power' if power else 'X-Station-Setup') != '1'
                or self.headers.get('Content-Type') != 'application/json'):
            return self.reply(status=403)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 1024:
                return self.reply(status=400)
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                return self.reply(status=400)
            service = self.server.power if power else getattr(self.server,'setup',None)
            if self.path.startswith('/reset/'):
                service = self.server.factory
            elif getattr(getattr(self.server,'factory',None),'running',False):
                return self.reply(b'{"error":"Reset in progress."}', 'application/json')
            if not service:
                return self.reply(status=404)
            result = service.action(self.path, body)
        except Exception:
            if power:
                return self.reply(b'{"accepted":false}', 'application/json')
            result = dict(error='Could not connect. Check the network and password.' if self.path=='/join'
                          else 'Wi-Fi is unavailable. Try scanning again.')
        self.reply(json.dumps(result).encode(), 'application/json')


if __name__ == '__main__':
    import pairing
    import factory
    server = ThreadingHTTPServer(('127.0.0.1',8734), Handler)
    radio = Radio()
    server.setup = Setup(radio, Path.home()/'.local/state/weather-standard/wifi-complete', pairing.installed())
    server.factory = factory.Factory(server.setup, Path.home())
    login = radio.bus.get_object('org.freedesktop.login1', '/org/freedesktop/login1', introspect=False)
    server.power = Power(radio.dbus.Interface(login, 'org.freedesktop.login1.Manager'))
    server.serve_forever()
