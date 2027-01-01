"""Standard kiosk only. A reset is explicit, single-use and never run at startup."""
import asyncio
import json
from pathlib import Path
import secrets
import shutil
import subprocess
import threading
import time
import urllib.request
import uuid

import pairing

KIOSK = 'weather-standard.service'


def kiosk(action, unit=KIOSK):
    subprocess.run(['systemctl','--user',action,unit],check=True,timeout=35)


def dashboard():
    with urllib.request.urlopen('http://127.0.0.1:8732/api/weather',timeout=10) as response:
        return json.load(response)


async def boards(pair, report):
    # Check firmware support and possession of both keys before issuing any erase.
    for erase in (False, True):
        for role in pairing.ROLES:
            report(('Clearing ' if erase else 'Checking ')+role+' sensor')
            try:
                ok = await asyncio.wait_for(pairing.control(pair.boards[role],erase=erase),24)
            except Exception:
                ok = False
            if not ok:
                return False
    return True


def clear_weather(data, ticket, edition='standard'):
    request = data/'.reset-request'
    request.write_text(ticket)
    try:
        for _ in range(90):
            time.sleep(.5)
            try:
                if ((data/'.reset-done').read_text()==ticket and
                        (data/'.reset-ticket').read_text()!=ticket and
                        dashboard()['edition']==edition):
                    return
            except (OSError,ValueError,KeyError):
                continue
        raise RuntimeError('Dashboard did not restart')
    finally:
        request.unlink(missing_ok=True)


def clear_browser(profile):
    if profile.is_symlink() or profile.resolve() != profile.absolute():
        raise RuntimeError('Unexpected browser path')
    if profile.exists():
        shutil.rmtree(profile)


class Confirmation:
    def __init__(self):
        self.pending = None
        self.running = False
        self.message = ''
        self.lock = threading.Lock()

    def action(self, route, body):
        with self.lock:
            if route == '/reset/status':
                return dict(busy=self.running, message=self.message)
            if self.running:
                return dict(error='Reset in progress.')
            problem = self.unavailable()
            if problem:
                return dict(error=problem)
            if route == '/reset/prepare':
                code = str(secrets.randbelow(9000)+1000)
                token = secrets.token_urlsafe(32)
                self.pending = (code, token, time.monotonic()+120)
                return dict(code=code, token=token)
            pending,self.pending = self.pending,None
            if (route!='/reset/confirm' or not pending or time.monotonic()>=pending[2]
                    or body.get('token')!=pending[1] or body.get('code')!=pending[0]):
                return dict(error='Code incorrect or expired. Start again.')
            self.running = True
            self.message = 'Checking the hub'
            threading.Thread(target=self.run,daemon=True).start()
            return dict(busy=True)

class Factory(Confirmation):
    def __init__(self, setup, home, *, special=False):
        super().__init__()
        self.setup = setup
        self.home = home
        self.edition = 'special' if special else 'standard'
        self.data = home/('weather-station/data' if special else 'weather-standard/data')
        self.unit = 'weather-dashboard.service' if special else KIOSK
        self.profile = home/'.config'/('weather-dashboard' if special else 'weather-standard-browser')

    def unavailable(self):
        if not self.setup.pair or self.setup.pair.status()['busy']:
            return 'Two paired sensors are required. Finish any Wi-Fi setup first.'

    def run(self):
        setup = self.setup
        def report(text):
            with self.lock:
                self.message = text
        stopped = False
        try:
            with setup.lock:
                state = dashboard()
                if (setup.pair.status()['busy'] or state['edition']!=self.edition
                        or self.data.resolve()!=self.data or (self.edition=='special' and
                        (not state.get('specialControls') or not (self.data/'.special-controls').is_file()))):
                    raise RuntimeError()
                ticket = (self.data/'.reset-ticket').read_text()
                if str(uuid.UUID(ticket))!=ticket or setup.pair.path.parent!=self.data:
                    raise RuntimeError()
                profiles = setup.radio.reset_profiles()
                if not asyncio.run(boards(setup.pair, report)):
                    report('Sensor check or reset failed. Keep both boards close and powered. Hub data is intact. Retry to finish both sensors.')
                    return
                report('Clearing saved networks')
                setup.marker.unlink(missing_ok=True)
                setup.retry = None
                setup.choices.clear()
                for profile in profiles:
                    profile.Delete()
                if setup.radio.reset_profiles():
                    raise RuntimeError()
                report('Clearing weather data and restarting the dashboard')
                with setup.pair.lock:
                    setup.pair.publish({})
                    clear_weather(self.data,ticket,self.edition)
                report('Reopening first-time setup')
                kiosk('stop',self.unit)
                stopped = True
                clear_browser(self.profile)
                report('Reset complete')
        except Exception:
            report('Could not finish. Check both sensors and retry the reset. Some settings may already be cleared.')
        finally:
            with self.lock:
                self.running = False
            if stopped:
                kiosk('start',self.unit)
