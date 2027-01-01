"""Special kiosk entry point. Uses its own installation paths and pairing keys."""
from pathlib import Path
import threading

import factory
import pairing
import setup


class LocalHandler(setup.Handler):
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
