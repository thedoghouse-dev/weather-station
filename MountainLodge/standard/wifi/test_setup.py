import json
import tempfile
import unittest
import threading
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import Mock, patch

import setup


class WifiTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.marker = Path(temp.name)/'state'/'complete'
        self.radio = Mock()
        self.radio.connected.return_value = None
        self.radio.scan.return_value = [dict(name='Test & <room>',kind='WPA2',strength=91,path='/fake/ap')]
        self.server = setup.ThreadingHTTPServer(('127.0.0.1',0),setup.Handler)
        self.server.setup = setup.Setup(self.radio,self.marker)
        self.login = Mock()
        self.login.CanReboot.return_value = self.login.CanPowerOff.return_value = 'yes'
        self.server.power = setup.Power(self.login)
        threading.Thread(target=self.server.serve_forever,kwargs={'poll_interval':.02},daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def request(self,path,body=None,**headers):
        conn = HTTPConnection(*self.server.server_address,timeout=3)
        conn.request('GET' if body is None else 'POST',path,json.dumps(body) if body is not None else None,
            {'Host':setup.ADDRESS,'Origin':setup.ORIGIN,'Content-Type':'application/json','X-Station-Setup':'1',**headers})
        res=conn.getresponse()
        content=res.read()
        conn.close()
        return res.status,content

    def test_welcome_until_completion_and_recovery(self):
        self.radio.connected.return_value='Current'
        self.assertIn(b'Connect to Wi-Fi',self.request('/')[1])
        self.assertFalse(self.marker.exists())
        self.assertTrue(json.loads(self.request('/finish',{})[1])['done'])
        self.assertEqual(self.marker.read_bytes(),b'')
        self.assertEqual(self.request('/')[0],302)
        self.radio.connected.return_value=None
        with patch('setup.time.sleep'):
            self.assertEqual(self.request('/')[0],200)

    def test_origin_and_validation(self):
        self.assertEqual(self.request('/scan',{},Origin='http://other')[0],403)
        self.assertEqual(self.request('/scan',{},Host='other')[0],403)
        self.assertEqual(self.request('/scan',{},**{'X-Station-Setup':''})[0],403)
        self.assertEqual(self.request('/join',{'password':'x'*2048})[0],400)
        self.request('/join',{'id':'arbitrary','password':'anything'})
        self.radio.join.assert_not_called()
        self.assertIn(b'error',self.request('/finish',{})[1])
        self.assertFalse(self.marker.exists())

    def power(self,stage,action,token=None):
        status,reply=self.request('/power/'+stage,{'action':action,'token':token},
            Origin=setup.DASHBOARD.rstrip('/'),**{'X-Station-Power':'1'})
        self.assertEqual(status,200)
        return json.loads(reply)

    def test_power_requires_local_dashboard_and_confirmation(self):
        route='/power/prepare'
        body={'action':'restart'}
        self.assertEqual(self.request(route,body)[0],403)
        self.assertEqual(self.request(route,body,Origin=setup.DASHBOARD.rstrip('/'))[0],403)
        self.assertEqual(self.request(route,body,Origin='http://other',**{'X-Station-Power':'1'})[0],403)
        self.assertFalse(self.power('prepare','other')['accepted'])
        self.assertFalse(self.power('confirm','restart')['accepted'])
        token=self.power('prepare','restart')['token']
        self.assertFalse(self.power('confirm','shutdown',token)['accepted'])
        self.assertFalse(self.power('confirm','restart',token)['accepted'])
        self.login.Reboot.assert_not_called()
        self.login.PowerOff.assert_not_called()

    def test_restart_is_single_use(self):
        token=self.power('prepare','restart')['token']
        self.assertTrue(self.power('confirm','restart',token)['accepted'])
        self.assertFalse(self.power('confirm','restart',token)['accepted'])
        self.login.Reboot.assert_called_once_with(False)
        self.login.PowerOff.assert_not_called()

    def test_shutdown_permission_and_expiry(self):
        self.login.CanPowerOff.return_value='challenge'
        self.assertFalse(self.power('prepare','shutdown')['accepted'])
        self.login.CanPowerOff.return_value='yes'
        token=self.power('prepare','shutdown')['token']
        self.server.power.pending=('shutdown',token,0)
        self.assertFalse(self.power('confirm','shutdown',token)['accepted'])
        self.login.PowerOff.assert_not_called()
        token=self.power('prepare','shutdown')['token']
        self.assertTrue(self.power('confirm','shutdown',token)['accepted'])
        self.login.PowerOff.assert_called_once_with(False)
        self.login.Reboot.assert_not_called()

    def test_connect_failure_retry_and_no_password_in_response(self):
        self.radio.join.side_effect=[RuntimeError('example-password'),True]
        for success in [False,True]:
            result=json.loads(self.request('/scan',{})[1])['networks'][0]
            self.assertNotIn('path',result)
            data={'id':result['id'],'password':'example-password'}
            status,response=self.request('/join',data)
            self.assertEqual(status,200)
            self.assertNotIn(b'example-password',response)
            self.assertEqual('current' in json.loads(response),success)
            self.assertIn(b'error',self.request('/join',data)[1])
        self.assertFalse(self.marker.exists())

    def test_supported_security(self):
        for flags,kind in [(0,'Open'),(256,'WPA2'),(1024,'WPA3'),(1280,'WPA2'),(512,'Unsupported')]:
            self.assertEqual(setup.security(dict(Flags=int(bool(flags)),RsnFlags=flags,WpaFlags=0)),kind)
        self.assertEqual(setup.security(dict(Flags=1,RsnFlags=0,WpaFlags=0)),'Unsupported')
        self.assertFalse(setup.valid_password('WPA2','short'))
        self.assertTrue(setup.valid_password('WPA2','2'*64))
        self.assertFalse(setup.valid_password('WPA2','z'*64))
        self.assertTrue(setup.valid_password('WPA3','a b!!'))
        self.assertFalse(setup.valid_password('Open','anything'))
        self.assertFalse(setup.valid_password('Unsupported','anything'))

    def fake_radio(self, state):
        radio = object.__new__(setup.Radio)
        radio.dbus = Mock(Dictionary=lambda d,**kw:d, ByteArray=bytes, ObjectPath=str, Boolean=bool)
        radio.manager = Mock()
        radio.manager.GetDeviceByIpIface.return_value = '/wifi'
        radio.manager.AddAndActivateConnection2.return_value = ('/new','/activating',{})
        ap = Mock()
        ap.GetAll.return_value = dict(Ssid=b'Cabin', RsnFlags=256, Flags=1, WpaFlags=0)
        profile = Mock()
        profile.GetSettings.return_value = {'connection':{},setup.SECURITY:{}}
        radio.interface = lambda path,_: profile if path=='/new' else ap
        radio.connected = lambda: 'Cabin'
        radio.prop = Mock(side_effect=['/previous','/old',state,'/'])
        return radio,profile

    @patch('setup.time.sleep')
    def test_only_save_success(self,_):
        radio,profile=self.fake_radio(2)
        self.assertTrue(radio.join(dict(name='Cabin',kind='WPA2',path='/ap'),'example-password'))
        settings,_,_,opts=radio.manager.AddAndActivateConnection2.call_args.args
        self.assertEqual(opts['persist'],'memory')
        self.assertFalse(settings['connection']['autoconnect'])
        saved=profile.Update.call_args.args[0]
        self.assertTrue(saved['connection']['autoconnect'])
        self.assertEqual(saved[setup.SECURITY]['psk'],'example-password')
        profile.Delete.assert_not_called()

    @patch('setup.time.sleep')
    def test_failure_removes_temporary_profile_and_reconnects(self,_):
        radio,profile=self.fake_radio(4)
        self.assertFalse(radio.join(dict(name='Cabin',kind='WPA2',path='/ap'),'example-password'))
        profile.Update.assert_not_called()
        profile.Delete.assert_called_once()
        radio.manager.ActivateConnection.assert_called_once_with('/old','/wifi','/')

if __name__=='__main__':
    unittest.main()
