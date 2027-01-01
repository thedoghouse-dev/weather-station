#pragma once
#ifdef C5_PAIRED
#include "PairSettings.h"
#include <BLE.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <psa/crypto.h>
#include <esp_random.h>

namespace pairing {
struct Network {
  char ssid[33];
  char password[65];
};
static Network saved{}, pending{};
static Preferences prefs;
static QueueHandle_t inbox;
static uint32_t started;
static bool trial, announced;
static uint8_t challenge[16], packet[128];
static size_t used;
static BLECharacteristic hello, receipt;
static psa_key_id_t key;
static const char *stage = "storage";

static void refresh() {
  used = 0;
  esp_fill_random(challenge, sizeof challenge);
  hello.setValue(challenge, sizeof challenge);
}

static void receive(BLECharacteristic c, const BLEConnInfo &) {
  size_t n = 0;
  const uint8_t *p = c.getValue(&n);
  if (!p || n < 2 || n > 20) return;
  if ((p[0] & 127) == 0) used = 0;
  if ((p[0] & 127) != used || used + n - 1 > sizeof packet) return;
  memcpy(packet + used, p + 1, n - 1);
  used += n - 1;
  if (!(p[0] & 128) || used < 30) return;
  uint8_t plain[100];
  size_t size = 0;
  psa_status_t result = psa_aead_decrypt(key, PSA_ALG_GCM, packet, 12, challenge, sizeof challenge,
      packet + 12, used - 12, plain, sizeof plain, &size);
  refresh();
  // Zero SSID length is reserved for authenticated control messages.
  // Echo the encrypted random ticket only after the requested operation.
  if (result == PSA_SUCCESS && size == 18 && plain[0] == 0) {
    if (plain[1] == 'P') receipt.setValue(plain + 2, 16);
    if (plain[1] == 'R') {
      Network reset{};
      memcpy(reset.password, plain + 2, 16);
      xQueueOverwrite(inbox, &reset);
    }
    return;
  }
  if (result != PSA_SUCCESS || !size || !plain[0] || plain[0] > 32 ||
      size < 1U + plain[0] || size > 65U + plain[0] || memchr(plain + 1, 0, size - 1)) return;
  Network next{};
  memcpy(next.ssid, plain + 1, plain[0]);
  memcpy(next.password, plain + 1 + plain[0], size - 1 - plain[0]);
  xQueueOverwrite(inbox, &next);
}

static void connectTo(const Network &net) {
  if (announced) MDNS.end();
  announced = false;
  WiFi.disconnect();
  if (net.ssid[0]) WiFi.begin(net.ssid, net.password[0] ? net.password : nullptr);
}

static void begin() {
  if (!prefs.begin("station4", false)) return;
  if (prefs.getBytesLength("network") == sizeof saved)
    prefs.getBytes("network", &saved, sizeof saved);
  if (saved.ssid[0]) connectTo(saved);
  stage = "crypto";
  inbox = xQueueCreate(1, sizeof(Network));
  if (!inbox || psa_crypto_init() != PSA_SUCCESS) return;
  psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
  psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_DECRYPT);
  psa_set_key_algorithm(&attr, PSA_ALG_GCM);
  psa_set_key_type(&attr, PSA_KEY_TYPE_AES);
  psa_set_key_bits(&attr, 256);
  if (psa_import_key(&attr, PAIR_KEY, sizeof PAIR_KEY, &key) != PSA_SUCCESS) return;
  stage = "BLE";
  if (!BLE.begin("C5")) return;
  stage = "server";
  BLEServer ble = BLE.createServer();
  if (!ble) return;
  ble.onDisconnect([](BLEServer s, const BLEConnInfo &, uint8_t){ s.startAdvertising(); });
  stage = "service";
  BLEUUID uuid(PAIR_SERVICE);
  BLEService svc = ble.createService(uuid);
  if (!svc) return;
  hello = svc.createCharacteristic(BLEUUID("ec549690-c907-4dda-8593-09932c7e62a1"), BLEProperty::Read, BLEPermission::ReadOpen);
  auto incoming = svc.createCharacteristic(BLEUUID("ec549690-c907-4dda-8593-09932c7e62a2"), BLEProperty::Write, BLEPermission::WriteOpen);
  stage = "characteristics";
  receipt = svc.createCharacteristic(BLEUUID("ec549690-c907-4dda-8593-09932c7e62a3"), BLEProperty::Read, BLEPermission::ReadOpen);
  if (!hello || !incoming || !receipt) return;
  receipt.setValue("ready");
  refresh();
  incoming.onWrite(receive);
  stage = "start";
  if (!ble.start()) return;
  stage = "advertising";
  auto adv = BLE.getAdvertising();
  adv.setScanResponse(true);
  adv.addServiceUUID(uuid);
  auto result = adv.start();
  if (result) stage = "ready";
  else Serial.println(result.toString());
}

static void tick() {
  if (inbox && xQueueReceive(inbox, &pending, 0)) {
    if (!pending.ssid[0]) {
      trial = false;
      if (!prefs.clear() || prefs.isKey("network")) return;
      saved = {};
      WiFi.setAutoReconnect(false);
      WiFi.disconnect(false, true);
      receipt.setValue(reinterpret_cast<const uint8_t *>(pending.password), 16);
      delay(3500);
      ESP.restart();
      return;
    }
    trial = true;
    started = millis();
    connectTo(pending);
  }
  if (trial && WiFi.isConnected() && WiFi.SSID() == pending.ssid && millis() - started > 1500) {
    if (!memcmp(&saved, &pending, sizeof saved) || prefs.putBytes("network", &pending, sizeof pending) == sizeof pending) {
      saved = pending;
      trial = false;
    }
  }
  if (trial && millis() - started > 45000) {
    trial = false;
    connectTo(saved);
  }
  if (!WiFi.isConnected() && announced) { MDNS.end(); announced = false; }
  if (WiFi.isConnected() && !trial && !announced) announced = MDNS.begin(PAIR_NAME);
}
}
#endif
