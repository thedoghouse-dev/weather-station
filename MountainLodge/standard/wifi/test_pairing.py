import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch, AsyncMock
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidTag
import pairing
import setup


class PairTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        config = root/'config'
        config.write_text(json.dumps({role:dict(service=str(pairing.uuid.uuid4()),
            key=pairing.secrets.token_hex(32), name=role, mac=role) for role in pairing.ROLES}))
        self.pair = pairing.Pair(config,root/'paired-hosts.json')
        self.radio = Mock()
        self.radio.scan.return_value = [dict(name='Lab', kind='WPA2', strength=80)]
        self.radio.join.return_value = True
        self.radio.connected.return_value = 'Lab'
        self.setup = setup.Setup(self.radio,root/'done',self.pair)

    def test_disconnect_eof_requires_verified_receipt(self):
        import asyncio
        import sys
        client = AsyncMock()
        client.__aenter__.return_value = client
        client.__aexit__.side_effect = EOFError
        bleak = Mock()
        bleak.BleakClient.return_value = client
        board = self.pair.boards['indoor']
        ticket = bytes(range(16))
        with patch.dict(sys.modules, {'bleak':bleak}), patch('pairing.device_for',return_value=True), \
                patch('pairing.secrets.token_bytes',side_effect=lambda n: ticket[:n]), patch('asyncio.sleep'):
            for erase in (False, True):
                client.read_gatt_char.side_effect = [bytes(16),ticket]
                self.assertTrue(asyncio.run(pairing.control(board,erase=erase)))
                for bad in ([bytes(16),EOFError()], [bytes(16)]*13):
                    client.read_gatt_char.side_effect = bad
                    with self.assertRaises(EOFError):
                        asyncio.run(pairing.control(board,erase=erase))

    def test_frames(self):
        key = AESGCM.generate_key(bit_length=256)
        challenge = bytes(range(16))
        parts = list(pairing.frames(key,challenge,'ñ'*16,'x'*64))
        self.assertTrue(all(len(p)<=20 for p in parts))
        self.assertEqual([p[0]&127 for p in parts],list(range(0,125,19)))
        self.assertTrue(parts[-1][0]&128)
        packet = b''.join(p[1:] for p in parts)
        self.assertEqual(AESGCM(key).decrypt(packet[:12],packet[12:],challenge),
                         bytes([32])+'ñ'.encode()*16+b'x'*64)
        with self.assertRaises(InvalidTag):
            AESGCM(key).decrypt(packet[:12],packet[12:],bytes(16))

    def join(self):
        key = self.setup.action('/scan',{})['networks'][0]['id']
        return self.setup.action('/join',dict(id=key,password='sample-test'))

    @patch('pairing.time.sleep')
    @patch('pairing.send',new_callable=AsyncMock)
    def test_retry_one_and_finish(self,send,sleep):
        self.assertTrue(self.join()['paired'])
        a={'indoor':'192.168.0.2'}
        b=dict(a,outdoor='192.168.0.3')
        with patch.object(self.pair,'probe',side_effect=[{}]+[a]*6):
            self.pair.cycle()
        self.assertEqual(send.await_count,2)
        self.assertIn('error',self.setup.action('/finish',{}))
        self.assertTrue(self.setup.action('/retry',{})['busy'])
        with patch.object(self.pair,'probe',side_effect=[a,b]):
            self.pair.cycle()
        self.assertEqual(send.await_count,3)
        self.assertEqual(send.await_args.args,(self.pair.boards['outdoor'],'Lab','sample-test'))
        self.assertEqual(self.radio.join.call_count,1)
        self.assertTrue(self.setup.action('/finish',{})['done'])
        self.assertIsNone(self.setup.retry)
        self.assertNotIn('sample-test',self.pair.path.read_text())

    def test_rejected_wifi(self):
        self.radio.join.return_value=False
        self.assertIn('error',self.join())
        self.assertIsNone(self.pair.pending)

    def test_fail_closed(self):
        with patch('pairing.socket.gethostbyname',return_value='127.0.0.1'):
            self.assertEqual(self.pair.probe(),{})
        self.assertIn('error', self.setup.action('/retry',{}))

    def test_discovery_updates_addresses(self):
        for addr in ('192.168.0.2','10.0.0.9'):
            with patch.object(self.pair,'probe',return_value={'outdoor':addr}):
                self.pair.cycle()
            self.assertEqual(json.loads(self.pair.path.read_text())['outdoor'],addr)
