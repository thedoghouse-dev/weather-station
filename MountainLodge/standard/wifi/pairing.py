"""Two factory-bound boards. Only addresses and freshness go to the dashboard."""
import asyncio
import http.client
import ipaddress
import json
import math
import os
from pathlib import Path
import secrets
import socket
import subprocess
import threading
import time
import uuid

ROLES = ('indoor', 'outdoor')
HELLO = 'ec549690-c907-4dda-8593-09932c7e62a1'
WRITE = 'ec549690-c907-4dda-8593-09932c7e62a2'
RECEIPT = 'ec549690-c907-4dda-8593-09932c7e62a3'


def frames(key, challenge, name, password):
    ssid, psk = name.encode(), password.encode()
    if len(challenge) != 16 or not 1 <= len(ssid) <= 32 or len(psk) > 64 or b'\0' in ssid+psk:
        raise ValueError('Invalid setup data')
    data = bytes([len(ssid)]) + ssid + psk
    yield from encrypted(key, challenge, data)


def encrypted(key, challenge, data):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if len(challenge) != 16:
        raise ValueError('Invalid challenge')
    nonce = secrets.token_bytes(12)
    packet = nonce + AESGCM(key).encrypt(nonce, data, bytes(challenge))
    for offset in range(0, len(packet), 19):
        last = offset + 19 >= len(packet)
        yield bytes([offset | (128 if last else 0)]) + packet[offset:offset+19]


async def device_for(board):
    from bleak import BleakScanner
    return await BleakScanner.find_device_by_filter(
        lambda d, a: board['service'] in a.service_uuids, timeout=6)


async def control(board, *, erase=False):
    from bleak import BleakClient
    device = await device_for(board)
    if not device:
        return False
    verified = False
    try:
        async with BleakClient(device, timeout=10) as client:
            challenge = await client.read_gatt_char(HELLO)
            ticket = secrets.token_bytes(16)
            command = (b'\0R' if erase else b'\0P') + ticket
            for part in encrypted(bytes.fromhex(board['key']), challenge, command):
                await client.write_gatt_char(WRITE, part, response=True)
            for _ in range(12):
                await asyncio.sleep(.15)
                if secrets.compare_digest(ticket, bytes(await client.read_gatt_char(RECEIPT))):
                    verified = True
                    break
    except EOFError:
        # BlueZ can close the bus during BleakClient.__aexit__ after a valid reply.
        if not verified:
            raise
    return verified


async def send(board, name, password):
    from bleak import BleakClient
    device = await device_for(board)
    if not device:
        return False
    async with BleakClient(device, timeout=12) as client:
        challenge = await client.read_gatt_char(HELLO)
        for part in frames(bytes.fromhex(board['key']), challenge, name, password):
            await client.write_gatt_char(WRITE, part, response=True)
    return True


def discover(board, role):
    addr = socket.gethostbyname(board['name']+'.local')
    ip = ipaddress.IPv4Address(addr)
    if not ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_unspecified:
        return None
    conn = http.client.HTTPConnection(addr, timeout=3)
    try:
        conn.request('GET', '/readings')
        res = conn.getresponse()
        if res.status != 200:
            return None
        sample = json.loads(res.read(512))
    finally:
        conn.close()
    neighbor = subprocess.check_output(['ip','neigh','show',addr,'dev','wlan0'], timeout=3, text=True)
    if board['mac'] not in neighbor.lower().split():
        return None
    if not all(math.isfinite(sample[k]) for k in ('f','rh','hpa')):
        return None
    if role == 'outdoor':
        if type(sample.get('freeze')) is not int or 'longest' not in sample:
            return None
    elif 'freeze' in sample:
        return None
    return addr


class Pair:
    def __init__(self, config, output):
        self.boards = json.loads(config.read_text())
        assert set(self.boards) == set(ROLES)
        for field in ('mac','name','service','key'):
            if len({b[field] for b in self.boards.values()}) != 2:
                raise ValueError('Duplicate board')
        for b in self.boards.values():
            uuid.UUID(b['service'])
            if len(bytes.fromhex(b['key'])) != 32:
                raise ValueError('Invalid key')
        self.path = output
        self.lock = threading.Lock()
        self.addresses = {}
        self.running = False
        self.pending = None
        self.wake = threading.Event()
        self.publish({})

    def publish(self, addresses):
        tmp = self.path.with_suffix('.tmp')
        tmp.write_text(json.dumps(dict(addresses, checked=int(time.time()*1000))))
        os.replace(tmp, self.path)
        self.addresses = addresses

    def status(self):
        with self.lock:
            return dict(sensors={role:role in self.addresses for role in ROLES}, busy=self.running)

    def start(self, name, password, retry=False):
        with self.lock:
            if self.running:
                return False
            self.publish({})
            self.pending = (name,password,retry)
            self.running = True
            self.wake.set()
            return True

    def probe(self):
        found = {}
        for role in ROLES:
            try:
                addr = discover(self.boards[role],role)
                if addr:
                    found[role] = addr
            except Exception:
                pass
        return found

    def cycle(self):
        with self.lock:
            task, self.pending = self.pending, None
        found = self.probe()
        if task:
            for role in ROLES:
                if task[2] and role in found:
                    continue
                try:
                    asyncio.run(asyncio.wait_for(send(self.boards[role],*task[:2]),timeout=24))
                except Exception:
                    continue
            time.sleep(3)
            for _ in range(6):
                found = self.probe()
                with self.lock:
                    self.publish(found)
                if len(found)==2:
                    break
                time.sleep(2)
        with self.lock:
            if not self.pending:
                self.publish(found)
            if task:
                self.running = False

    def run(self):
        while True:
            try:
                self.cycle()
            except Exception:
                with self.lock:
                    self.running = self.pending is not None
                    self.addresses = {}
            self.wake.wait(12)
            self.wake.clear()


def installed():
    config = Path.home()/'.local/state/weather-standard/pair.json'
    if not config.is_file():
        return None
    pair = Pair(config, Path.home()/'weather-standard/data/paired-hosts.json')
    threading.Thread(target=pair.run,daemon=True).start()
    return pair
