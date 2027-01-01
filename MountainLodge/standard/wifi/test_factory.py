import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch
import threading
import uuid

import factory
import setup


class FactoryTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home=Path(temp.name)
        self.data=self.home/'weather-standard/data'
        self.data.mkdir(parents=True)
        (self.data/'.reset-ticket').write_text(str(uuid.uuid4()))
        pair=Mock(path=self.data/'paired-hosts.json', boards={'indoor':1,'outdoor':2},lock=threading.Lock())
        pair.status.return_value={'busy':False}
        self.setup=setup.Setup(Mock(),self.home/'marker',pair)
        self.setup.marker.touch()
        self.reset=factory.Factory(self.setup,self.home)
        self.profile=Mock()
        self.setup.radio.reset_profiles.side_effect=[[self.profile],[]]
        self.browser=self.home/'.config/weather-standard-browser'
        self.browser.mkdir(parents=True)
        (self.browser/'photo').touch()
        self.other=self.home/'.config/other'
        self.other.touch()

    def test_confirmation(self):
        action=self.reset.action
        with patch('factory.threading.Thread') as worker:
            for bad in [{'code':'bad'},{'token':'bad'}]:
                p=action('/reset/prepare',{})
                self.assertIn('error',action('/reset/confirm',{**p,**bad}))
                self.assertIn('error',action('/reset/confirm',p))
            p=action('/reset/prepare',{})
            with patch('factory.time.monotonic',return_value=1e15):
                self.assertIn('error',action('/reset/confirm',p))
            worker.assert_not_called()
            p=action('/reset/prepare',{})
            self.assertTrue(action('/reset/confirm',p)['busy'])
            self.assertIn('error',action('/reset/confirm',p))
            worker.return_value.start.assert_called_once()

    def test_special_or_missing_board(self):
        with patch('factory.dashboard',return_value={'edition':'special'}),patch('pairing.control') as control:
            self.reset.run()
            control.assert_not_called()
        self.assertTrue(self.setup.marker.exists())
        self.profile.Delete.assert_not_called()

    def test_sensor_failure(self):
        for results in ([True,False],[True,True,True,False]):
            self.setup.radio.reset_profiles.side_effect=[[self.profile]]
            with patch('factory.dashboard',return_value={'edition':'standard'}),patch('pairing.control',new=AsyncMock(side_effect=results)) as control:
                self.reset.run()
                self.assertEqual([c.kwargs['erase'] for c in control.await_args_list],
                                 [False,False]+[True]*(len(results)-2))
            self.profile.Delete.assert_not_called()
            self.assertTrue(self.setup.marker.exists())
            self.assertTrue(self.browser.exists())

    def test_complete(self):
        with patch('factory.dashboard',return_value={'edition':'standard'}),patch('pairing.control',return_value=True),patch('factory.clear_weather') as clear,patch('factory.kiosk') as kiosk:
            self.reset.run()
            clear.assert_called_once()
            self.assertEqual([x.args[0] for x in kiosk.call_args_list],['stop','start'])
        self.profile.Delete.assert_called_once()
        self.assertFalse(self.setup.marker.exists())
        self.assertFalse(self.browser.exists())
        self.assertTrue(self.other.exists())

    def test_only_wireless(self):
        r=object.__new__(setup.Radio)
        r.manager=Mock()
        r.manager.GetPermissions.return_value={setup.NM+'.settings.modify.system':'yes'}
        settings=Mock()
        settings.ListConnections.return_value=[1,2,3]
        profiles=[Mock() for _ in range(3)]
        for p,kind,iface in zip(profiles,[setup.WIRELESS,setup.WIRELESS,'ethernet'],['wlan0','wlan1','eth0']):
            p.GetSettings.return_value={'connection':{'type':kind,'interface-name':iface}}
        r.interface=Mock(side_effect=[settings,*profiles])
        self.assertEqual(r.reset_profiles(),profiles[:1])
