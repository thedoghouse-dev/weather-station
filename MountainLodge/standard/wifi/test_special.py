import json
from http.client import HTTPConnection
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch
import uuid

import setup
import special


class SpecialTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        pair = Mock(lock=threading.Lock(),path=self.home/'weather-station/data/paired-hosts.json')
        pair.status.return_value = {'busy':False}
        radio = Mock()
        radio.reset_profiles.side_effect = [[Mock()],[]]
        self.setup = setup.Setup(radio,self.home/'marker',pair)
        self.reset = special.factory.Factory(self.setup,self.home,special=True)
        self.reset.data.mkdir(parents=True)
        (self.reset.data/'.special-controls').touch()
        self.server = setup.ThreadingHTTPServer(('127.0.0.1',0),special.LocalHandler)
        self.server.factory = self.reset
        self.server.setup = self.setup
        self.login = Mock()
        self.login.CanReboot.return_value = 'yes'
        self.server.power = setup.Power(self.login)
        threading.Thread(target=self.server.serve_forever,args=(.02,),daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def request(self, path, body=None, origin=None):
        conn = HTTPConnection(*self.server.server_address,timeout=3)
        power = path.startswith('/power/')
        headers = {'Host':setup.ADDRESS, 'Content-Type':'application/json',
                   'Origin':origin or (setup.DASHBOARD.rstrip('/') if power else setup.ORIGIN),
                   'X-Station-Power' if power else 'X-Station-Setup':'1'}
        conn.request('GET' if body is None else 'POST',path,json.dumps(body),headers)
        res = conn.getresponse()
        status, data = res.status,res.read()
        conn.close()
        return status,data

    def test_routes(self):
        status, html = self.request('/reset')
        self.assertEqual(status,200)
        self.assertIn(b'Special Edition',html)
        self.assertIn(b'Erase all saved Wi-Fi',html)
        self.assertEqual(self.request('/network')[0],200)
        self.assertEqual(self.request('/join',{},'http://other')[0],403)
        self.assertEqual(self.request('/reset/prepare',{},'http://other')[0],403)
        self.assertEqual(self.request('/power/prepare',{},'http://other')[0],403)
        self.login.Reboot.assert_not_called()

    def test_startup(self):
        self.assertIn(b'Weather Station',self.request('/')[1])
        for url in ('/startup.css','/startup.js'):
            self.assertEqual(self.request(url)[0],200)
        status = lambda: self.request('/startup-status')[1]
        self.assertEqual(status(),b'setup')
        self.setup.marker.touch()
        self.setup.radio.connected.return_value = None
        self.assertEqual(status(),b'wifi')
        self.setup.radio.connected.return_value = 'test'
        with patch('special.urllib.request.urlopen') as page, patch('factory.dashboard') as dashboard:
            page.side_effect = ConnectionRefusedError()
            self.assertEqual(status(),b'waiting')
            dashboard.assert_not_called()
            page.side_effect = None
            page.return_value.__enter__.return_value.status = 200
            dashboard.side_effect = [TimeoutError(),{'edition':'standard'},{'edition':'special'}]
            self.assertEqual(status(),b'waiting')
            self.assertEqual(status(),b'waiting')
            self.assertEqual(status(),b'ready')

    def test_restart(self):
        body = dict(action='restart')
        body.update(json.loads(self.request('/power/prepare',body)[1]))
        self.login.Reboot.assert_not_called()
        for _ in range(2):
            self.request('/power/confirm',body)
        self.login.Reboot.assert_called_once_with(False)

    def test_confirmation(self):
        prepare = lambda: self.reset.action('/reset/prepare',{})
        with patch('factory.threading.Thread') as worker:
            request = prepare()
            self.assertIn('error',self.reset.action('/reset/confirm',dict(request,code='bad')))
            self.assertIn('error',self.reset.action('/reset/confirm',request))
            request = prepare()
            with patch('factory.time.monotonic',return_value=1e12):
                self.assertIn('error',self.reset.action('/reset/confirm',request))
            worker.assert_not_called()
            request = prepare()
            self.assertTrue(self.reset.action('/reset/confirm',request)['busy'])
            self.assertIn('error',self.reset.action('/reset/confirm',request))
            worker.return_value.start.assert_called_once()

    def test_reset_scope(self):
        ticket = str(uuid.uuid4())
        (self.reset.data/'.reset-ticket').write_text(ticket)
        profile = self.home/'.config/weather-dashboard'
        profile.mkdir(parents=True)
        other = self.home/'.config/calendar'
        other.touch()
        with patch('factory.dashboard',return_value=dict(edition='standard')) as state, \
             patch('factory.boards',return_value=True) as boards, \
             patch('factory.clear_weather') as clear, patch('factory.kiosk') as kiosk:
            self.reset.run()
            clear.assert_not_called()
            boards.assert_not_called()
            self.assertTrue(profile.exists())
            state.return_value = dict(edition='special',specialControls=True)
            self.reset.run()
            boards.assert_awaited_once()
            clear.assert_called_once_with(self.reset.data,ticket,'special')
            self.assertEqual([call.args[0] for call in kiosk.call_args_list],['stop','start'])
        self.assertTrue(other.exists())
        self.assertFalse(profile.exists())
