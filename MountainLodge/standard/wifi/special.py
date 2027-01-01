"""Special kiosk entry point. Uses its own installation paths and pairing keys."""
from pathlib import Path
import threading
import urllib.request

import factory
import pairing
import setup


def startup_state(service):
    if not service.marker.exists():
        return 'setup'
    try:
        with service.lock:
            if not service.radio.connected():
                return 'wifi'
    except Exception:
        return 'wifi'
    try:
        with urllib.request.urlopen(setup.DASHBOARD,timeout=2) as response:
            if response.status != 200 or not response.read(1):
                return 'waiting'
        if factory.dashboard().get('edition') == 'special':
            return 'ready'
    except (OSError,ValueError,AttributeError):
        pass
    return 'waiting'


class LocalHandler(setup.Handler):
    def do_GET(self):
        if self.headers.get('Host') != setup.ADDRESS:
            return self.reply(status=403)
        if self.path == '/startup-status':
            return self.reply(startup_state(self.server.setup).encode())
        assets = {'/':('startup.html','text/html'), '/startup.css':('startup.css','text/css'),
                  '/startup.js':('startup.js','text/javascript')}
        if self.path in assets:
            name,mime = assets[self.path]
            return self.reply((setup.ROOT/name).read_bytes(),mime+'; charset=utf-8')
        super().do_GET()

    def reply(self, data=b'', mime='text/plain', status=200):
        if mime.startswith('text/html'):
            data = data.replace(b'Standard Edition', b'Special Edition').replace(
                b'Software, screen rotation, factory pairings and external backups stay intact.',
                b'Calendar, remote access configuration, factory pairings and external backups stay intact. '
                b'Extra sensors must be added again.')
        super().reply(data,mime,status)


if __name__ == '__main__':
    import dbus
    import bleak
    home = Path.home()
    root = home/'weather-station'
    state = home/'.local/state/weather-special'
    if (root/'releases/edition').read_text().strip() != 'special':
        raise SystemExit('Special Edition required')
    server = setup.ThreadingHTTPServer(('127.0.0.1',8734),LocalHandler)
    radio = setup.Radio()
    pair = pairing.Pair(state/'pair.json', root/'data/paired-hosts.json')
    server.setup = setup.Setup(radio, state/'wifi-complete', pair)
    server.factory = factory.Factory(server.setup, home, special=True)
    login = radio.bus.get_object('org.freedesktop.login1','/org/freedesktop/login1',introspect=False)
    server.power = setup.Power(dbus.Interface(login,'org.freedesktop.login1.Manager'))
    threading.Thread(target=pair.run, daemon=True).start()
    server.serve_forever()
