#include "config_service.h"
#include "../../contracts/config_framing.h"
#include <Preferences.h>
#include <esp_system.h>
#include <mbedtls/sha256.h>
#include <memory>
#include <initializer_list>
#include <stdlib.h>

namespace uc {
ConfigService configService;
namespace {
#if defined(CLIKKA_ROLE_RX) && defined(CLIKKA_ROLE_TX)
#error "Select exactly one firmware role"
#elif defined(CLIKKA_ROLE_RX)
constexpr const char *kFirmwareRole = "rx";
#elif defined(CLIKKA_ROLE_TX)
constexpr const char *kFirmwareRole = "tx";
#else
constexpr const char *kFirmwareRole = nullptr;
#endif
String randomHex(size_t n) {
  String s;
  const char *h = "0123456789abcdef";
  for (size_t i = 0; i < n; i++) {
    uint8_t b = esp_random();
    s += h[b >> 4];
    s += h[b & 15];
  }
  return s;
}
bool hex(const String &s, size_t n) {
  if (s.length() != n) {
    return false;
  }
  for (char c : s) {
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) {
      return false;
    }
  }
  return true;
}
bool validRadioKey(const String &key) {
  return hex(key, 64) && key != "0000000000000000000000000000000000000000000000000000000000000000";
}
String keyHex(const radio_broadcast::Key &key) {
  if (!key.valid()) {
    return "";
  }
  char hex[65];
  key.toHex(hex);
  return String(hex);
}
bool equalSecret(const String &a, const String &b) {
  uint32_t d = a.length() ^ b.length();
  for (size_t i = 0; i < a.length(); i++) {
    d |= a[i] ^ (i < b.length() ? b[i] : 0);
  }
  return d == 0;
}
String digest(const String &s) {
  uint8_t out[32];
  mbedtls_sha256((const uint8_t *)s.c_str(), s.length(), out, 0);
  String r;
  char b[3];
  for (auto v : out) {
    snprintf(b, 3, "%02x", v);
    r += b;
  }
  return r;
}
bool hasOnlyKeys(JsonVariantConst object, std::initializer_list<const char *> allowed) {
  if (!object.is<JsonObjectConst>()) {
    return false;
  }
  for (JsonPairConst field : object.as<JsonObjectConst>()) {
    bool matched = false;
    for (const char *name : allowed) {
      if (field.key().size() == strlen(name) &&
          !memcmp(field.key().c_str(), name, field.key().size())) {
        matched = true;
        break;
      }
    }
    if (!matched) {
      return false;
    }
  }
  return true;
}
bool validRequestFields(const String &op, JsonVariantConst request) {
  if (op == "receiver") {
    return hasOnlyKeys(request, {"v", "id", "op", "deviceId", "request"});
  }
  if (op == "code") {
    return hasOnlyKeys(request, {"v", "id", "op", "code"});
  }
  if (op == "authorize") {
    return hasOnlyKeys(request, {"v", "id", "op", "token"});
  }
  if (op == "validate") {
    return hasOnlyKeys(request, {"v", "id", "op", "session", "config", "secrets"});
  }
  if (op == "apply") {
    return hasOnlyKeys(request, {"v", "id", "op", "session", "expectedRevision", "transactionId"});
  }
  if (op == "result") {
    return hasOnlyKeys(request, {"v", "id", "op", "transactionId"});
  }
  if (op == "cancel") {
    return hasOnlyKeys(request, {"v", "id", "op", "session"});
  }
  if (op == "cloud") {
    return hasOnlyKeys(request, {"v", "id", "op", "room", "token"});
  }
  return hasOnlyKeys(request, {"v", "id", "op"});
}

bool integer(JsonVariantConst v, int lo, int hi) {
  return v.is<int>() && v.as<int>() >= lo && v.as<int>() <= hi;
}
bool oneOf(const String &value, std::initializer_list<const char *> allowed) {
  for (const char *name : allowed) {
    if (value.length() == strlen(name) && value == name) {
      return true;
    }
  }
  return false;
}
bool text(JsonVariantConst v, size_t lo, size_t hi) {
  if (!v.is<const char *>()) {
    return false;
  }
  auto value = v.as<JsonString>();
  return value.size() >= lo && value.size() <= hi && strlen(value.c_str()) == value.size();
}
// Keep dormant local mappings when upgrading a LoRa-only TX.
void migrateActions(JsonVariant c) {
  bool tx = kFirmwareRole ? !strcmp(kFirmwareRole, "tx") : c["role"] != "rx";
  for (auto p : c["profiles"].as<JsonArray>()) {
    for (const char *event : {"previous", "next"}) {
      JsonDocument old;
      old.set(p[event]);
      old["type"] = p["output"];
      old["host"] = p["host"];
      old["port"] = p["port"];
      old["enabled"] = !tx || c["route"] == "direct";
      auto actions = p[event].to<JsonArray>();
      if (tx) {
        auto radio = actions.add<JsonObject>();
        radio.set(old.as<JsonObjectConst>());
        radio["type"] = "lora";
        radio["enabled"] = true;
        radio["host"] = "";
        radio["port"] = 8000;
      }
      actions.add(old.as<JsonObjectConst>());
    }
    p.remove("output");
    p.remove("host");
    p.remove("port");
  }
  c.remove("route");
  c["schemaVersion"] = 4;
}
void defaults(JsonDocument &d, const String &deviceName) {
  d.clear();
  d["schemaVersion"] = 3;
  d["revision"] = 0;
  d["role"] = kFirmwareRole ? kFirmwareRole : "tx";
  d["route"] = "lora";
  d["activeProfile"] = 0;
  d["radio"] = "balanced";
  d["peers"].to<JsonArray>();
  d["activePeer"] = 0;
  d["wifi"].to<JsonArray>();
  auto p = d["profiles"].to<JsonArray>().add<JsonObject>();
  p["name"] = deviceName;
  p["output"] = "ble_keyboard";
  p["host"] = "";
  p["port"] = 8000;
  for (const char *k : {"previous", "next"}) {
    bool prev = strcmp(k, "previous") == 0;
    auto a = p[k].to<JsonObject>();
    a["key"] = prev ? 80 : 79;
    a["modifiers"] = 0;
    a["midi"]["type"] = "note";
    a["midi"]["channel"] = 1;
    a["midi"]["number"] = prev ? 60 : 62;
    a["midi"]["value"] = 100;
    a["osc"] = prev ? "/previous" : "/next";
    a["payload"] = prev ? "previous" : "next";
  }
  migrateActions(d.as<JsonVariant>());
}
bool validMapping(JsonVariantConst a) {
  if (!integer(a["key"], 0, 101) || !integer(a["modifiers"], 0, 255) ||
      !text(a["payload"], 0, 128) || !text(a["osc"], 1, 64)) {
    return false;
  }
  String osc = a["osc"].as<String>();
  if (osc[0] != '/') {
    return false;
  }
  for (char c : osc) {
    if (!isalnum((unsigned char)c) && c != '/' && c != '_' && c != '-') {
      return false;
    }
  }
  auto m = a["midi"];
  return hasOnlyKeys(m, {"type", "channel", "number", "value"}) &&
         oneOf(m["type"].as<String>(), {"note", "cc", "program"}) && integer(m["channel"], 1, 16) &&
         integer(m["number"], 0, 127) && integer(m["value"], 0, 127);
}
bool validEndpoint(JsonVariantConst a, const char *typeKey, bool allowRemovedOutput) {
  if (!text(a["host"], 0, 63) || !integer(a["port"], 1, 65535)) {
    return false;
  }
  String type = a[typeKey].as<String>(), host = a["host"].as<String>();
  if (!oneOf(type, {"lora", "usb_companion", "ble_keyboard", "ble_midi", "osc_udp", "udp", "tcp", "cloud", "lan"}) &&
      !(allowRemovedOutput && type == "propresenter")) {
    return false;
  }
  for (char ch : host) {
    if (!isalnum((unsigned char)ch) && ch != '.' && ch != '-') {
      return false;
    }
  }
  if ((type == "osc_udp" || type == "udp" || type == "tcp" || type == "propresenter") && host.isEmpty()) {
    return false;
  }
  return type != "cloud" || ((host == "api.clikka.org" || host == "api.uberclicker.com") && a["port"] == 443);
}
bool validActions(JsonVariantConst actions, bool allowRemovedOutput) {
  if (!actions.is<JsonArrayConst>() || actions.size() > 8) {
    return false;
  }
  bool usb = false, keyboard = false;
  for (auto a : actions.as<JsonArrayConst>()) {
    if (a["enabled"] == true) {
      if (a["type"] == "usb_companion") {
        if (usb) return false;
        usb = true;
      }
      keyboard |= a["type"] == "ble_keyboard";
      if (keyboard && usb) return false;
    }
    if (!hasOnlyKeys(
            a, {"type", "enabled", "host", "port", "key", "modifiers", "midi", "osc", "payload"}) ||
        a.size() != 9 || !a["enabled"].is<bool>() || !validEndpoint(a, "type", allowRemovedOutput) ||
        !validMapping(a)) {
      return false;
    }
  }
  return true;
}
bool validConfig(JsonVariantConst config, const String &id, bool legacy = false,
                 bool allowRemovedOutput = false) {
  const bool validFields =
      legacy ? hasOnlyKeys(config, {"schemaVersion", "revision", "role", "route", "activeProfile",
                                    "profiles", "wifi", "radio", "peers", "activePeer"})
             : hasOnlyKeys(config, {"schemaVersion", "revision", "role", "activeProfile",
                                    "profiles", "wifi", "radio", "peers", "activePeer", "backlight", "radioBand"});
  const bool hasBacklight = config["backlight"].is<JsonVariantConst>();
  const bool hasBand = config["radioBand"].is<JsonVariantConst>();
  if (hasBand && (!config["radioBand"].is<int>() ||
                  (config["radioBand"] != 868 && config["radioBand"] != 915))) {
    return false;
  }
  if (!validFields || (hasBacklight && !config["backlight"].is<bool>()) ||
      config.as<JsonObjectConst>().size() != (legacy ? 10 : 9 + unsigned(hasBacklight) + unsigned(hasBand)) ||
      !config["schemaVersion"].is<int>() || config["schemaVersion"] != (legacy ? 3 : 4) ||
      !config["revision"].is<uint32_t>() || config["revision"].as<uint32_t>() == UINT32_MAX) {
    return false;
  }
  if (!oneOf(config["role"].as<String>(), {"tx", "rx"}) ||
      (legacy && !oneOf(config["route"].as<String>(), {"lora", "direct"})) ||
      !oneOf(config["radio"].as<String>(), {"balanced", "long_range"})) {
    return false;
  }
  auto profiles = config["profiles"].as<JsonArrayConst>();
  if (!profiles || profiles.size() < 1 || profiles.size() > 4 ||
      !integer(config["activeProfile"], 0, profiles.size() - 1)) {
    return false;
  }
  for (auto profile : profiles) {
    if (legacy) {
      if (!hasOnlyKeys(profile, {"name", "output", "host", "port", "previous", "next"}) ||
          profile.size() != 6 || !text(profile["name"], 1, 24) || profile["output"] == "lora" ||
          !validEndpoint(profile, "output", allowRemovedOutput)) {
        return false;
      }
      for (const char *event : {"previous", "next"}) {
        if (!hasOnlyKeys(profile[event], {"key", "modifiers", "midi", "osc", "payload"}) ||
            profile[event].size() != 5 || !validMapping(profile[event])) {
          return false;
        }
      }
    } else if (!hasOnlyKeys(profile, {"name", "previous", "next"}) || profile.size() != 3 ||
               !text(profile["name"], 1, 24) || !validActions(profile["previous"], allowRemovedOutput) ||
               !validActions(profile["next"], allowRemovedOutput)) {
      return false;
    }
  }
  auto networks = config["wifi"].as<JsonArrayConst>();
  if (!networks) {
    return false;
  }
  for (size_t i = 0; i < networks.size(); ++i) {
    auto network = networks[i];
    if (!hasOnlyKeys(network, {"ssid", "configured"}) ||
        network.as<JsonObjectConst>().size() != 2 || !text(network["ssid"], 1, 32) ||
        !network["configured"].is<bool>()) {
      return false;
    }
    for (size_t j = 0; j < i; ++j) {
      if (networks[j]["ssid"] == network["ssid"]) {
        return false;
      }
    }
  }
  auto peers = config["peers"].as<JsonArrayConst>();
  if (!peers || peers.size() > (config["role"] == "rx" ? 1 : 8) ||
      !integer(config["activePeer"], 0, peers.size() ? peers.size() - 1 : 0)) {
    return false;
  }
  for (size_t i = 0; i < peers.size(); i++) {
    auto peer = peers[i];
    if (!hasOnlyKeys(peer, {"deviceId", "pairId", "name", "adminAuthorized"}) ||
        peer.as<JsonObjectConst>().size() != 4 || !text(peer["deviceId"], 12, 12) ||
        !hex(peer["deviceId"].as<String>(), 12) || peer["deviceId"] == id ||
        !text(peer["pairId"], 16, 16) || !hex(peer["pairId"].as<String>(), 16) ||
        !text(peer["name"], 1, 24) || !peer["adminAuthorized"].is<bool>()) {
      return false;
    }
    for (size_t j = 0; j < i; j++) {
      if (peers[j]["deviceId"] == peer["deviceId"] || peers[j]["pairId"] == peer["pairId"]) {
        return false;
      }
    }
  }
  return true;
}
} // namespace
struct ConfigService::Impl {
  ConfigHooks hooks;
  JsonDocument committed, staged, pairs, stagedPairs, receipts, wifi, stagedWifi, cloud;
  String owner, session, device, version, initialDeviceName;
  radio_broadcast::Keyring radioKeys, stagedRadioKeys;
  char activeSlot = 0;
  bool serialContext = false, editSerial = false;
  bool remoteContext = false, editRemote = false, remotePending = false, remoteTaken = false,
       remoteAvailable = false, recoveryRequired = false;
  String remotePeer, remotePayload, contextPeer, remoteOperation, remoteEditPeer, remoteEditSession,
      cancelPeer, cancelSession;
  uint32_t remoteId = 0, remoteLogicalId = 0, nextRemoteId = 1, remoteAt = 0, remoteProgressAt = 0;
  uint32_t setupAt = 0, setupDuration = 0, editAt = 0, passkey = 0;
  bool setup = false, editing = false, dirtyStatus = true;
  String response;
  void scheduleRemoteCancellation() {
    if (!remoteEditSession.isEmpty()) {
      cancelPeer = remoteEditPeer;
      cancelSession = remoteEditSession;
      remoteEditSession = "";
      remoteEditPeer = "";
    }
  }
  void stopEdit() {
    if (editing) {
      editing = false;
      staged.clear();
      stagedWifi.clear();
      stagedPairs.clear();
      stagedRadioKeys = {};
      session = "";
      if (hooks.pauseOutput) {
        hooks.pauseOutput(setup);
      }
      dirtyStatus = true;
    }
  }
  String readSlot(Preferences &n, const char *slot, bool &failed) {
    size_t size = n.getBytesLength(slot);
    if (!size) {
      return n.getString(slot); // Legacy string records remain readable.
    }
    if (size > kConfigMaxMessage) {
      failed = true;
      return "";
    }
    std::unique_ptr<char[]> bytes(new (std::nothrow) char[size + 1]);
    if (!bytes || n.getBytes(slot, bytes.get(), size) != size || memchr(bytes.get(), 0, size)) {
      failed = true;
      return "";
    }
    bytes[size] = 0;
    return String(bytes.get());
  }
  String storedRecord(const JsonDocument &config, const String &o, const JsonDocument &w,
                      const JsonDocument &p, const JsonDocument *history = nullptr,
                      const JsonDocument *connection = nullptr, const radio_broadcast::Keyring *newRadioKeys = nullptr) {
    JsonDocument r;
    r["config"] = config;
    r["owner"] = o;
    r["wifi"] = w;
    r["pairs"] = p;
    const auto &keys = newRadioKeys ? *newRadioKeys : radioKeys;
    if (keys.shared.valid()) {
      r["radioKey"] = keyHex(keys.shared);
    }
    for (unsigned i = 0; i < keys.count; ++i) {
      const auto &tx = keys.entries[i];
      char id[13];
      snprintf(id, sizeof(id), "%012llx", (unsigned long long)tx.id);
      r["radioTx"][String(id)]["key"] = keyHex(tx.key);
      r["radioTx"][String(id)]["longRange"] = tx.longRange;
    }
    r["cloud"] = connection ? *connection : cloud;
    r["receipts"] = history ? *history : receipts;
    if (r.overflowed()) {
      return "";
    }
    String payload;
    serializeJson(r, payload);
    JsonDocument envelope;
    // Store one JSON object, avoiding a second layer of escaping and NVS's 4KB string limit.
    envelope["record"] = r;
    envelope["sha256"] = digest(payload);
    String bytes;
    serializeJson(envelope, bytes);
    return bytes;
  }
  bool save(const JsonDocument &config, const String &o, const JsonDocument &w,
            const JsonDocument &p, const JsonDocument *history = nullptr,
            const JsonDocument *connection = nullptr, const radio_broadcast::Keyring *newRadioKeys = nullptr) {
    String bytes = storedRecord(config, o, w, p, history, connection, newRadioKeys);
    if (bytes.isEmpty() || bytes.length() > kConfigMaxMessage) {
      return false;
    }
    Preferences n;
    if (!n.begin("uc-config", false)) {
      return false;
    }
    const char *slot = activeSlot == 'a'                         ? "b"
                       : activeSlot == 'b'                       ? "a"
                       : (config["revision"].as<uint32_t>() % 2) ? "b"
                                                                 : "a";
    // Only discard the inactive slot; the current complete record survives power loss and GC.
    if (n.isKey(slot) && !n.remove(slot)) {
      n.end();
      return false;
    }
    size_t written = n.putBytes(slot, bytes.c_str(), bytes.length());
    bool failed = false;
    String read = readSlot(n, slot, failed);
    n.end();
    if (failed) {
      recoveryRequired = true;
      dirtyStatus = true;
      if (hooks.pauseOutput) {
        hooks.pauseOutput(true);
      }
    }
    bool ok = !failed && written == bytes.length() && read == bytes;
    if (ok) {
      activeSlot = slot[0];
    }
    return ok;
  }
  void load() {
    defaults(committed, initialDeviceName);
    radioKeys = {};
    wifi.to<JsonObject>();
    activeSlot = 0;
    Preferences n;
    if (!n.begin("uc-config", true)) {
      return;
    }
    uint32_t highest = 0;
    bool found = false, present = false, unsupported = false, readFailed = false;
    for (const char *slot : {"a", "b"}) {
      String raw = readSlot(n, slot, readFailed);
      if (!raw.isEmpty()) {
        present = true;
      }
      JsonDocument e, r;
      if (deserializeJson(e, raw)) {
        continue;
      }
      String payload;
      if (e["record"].is<JsonObjectConst>()) {
        r.set(e["record"]);
        serializeJson(r, payload);
      } else {
        payload = e["payload"].as<String>();
        if (deserializeJson(r, payload)) {
          continue;
        }
      }
      if (!equalSecret(e["sha256"].as<String>(), digest(payload))) {
        continue;
      }
      uint32_t rev = r["config"]["revision"];
      if (r["config"]["schemaVersion"] != 1 && r["config"]["schemaVersion"] != 2 &&
          r["config"]["schemaVersion"] != 3 && r["config"]["schemaVersion"] != 4) {
        unsupported = true;
        continue;
      }
      if (r["config"]["schemaVersion"] == 1) {
        auto c = r["config"];
        JsonDocument old;
        old.set(c["peer"]);
        c.remove("peer");
        c["schemaVersion"] = 2;
        c["activePeer"] = 0;
        auto peers = c["peers"].to<JsonArray>();
        if (!old.isNull()) {
          auto p = peers.add<JsonObject>();
          p["deviceId"] = old["deviceId"];
          p["pairId"] = old["pairId"];
          p["name"] = "Paired device";
          p["adminAuthorized"] = false;
          r["pairs"][old["deviceId"].as<String>()] = r["pair"];
        }
      }
      if (r["config"]["schemaVersion"] == 2) {
        auto old = r["config"]["wifi"];
        if (!hasOnlyKeys(old, {"ssid", "configured"}) || old.size() != 2 ||
            !text(old["ssid"], 0, 32) || !old["configured"].is<bool>() || !text(r["wifi"], 0, 63)) {
          continue;
        }
        String ssid = old["ssid"].as<String>(), password = r["wifi"].as<String>();
        if ((!password.isEmpty() && (password.length() < 8 || ssid.isEmpty())) ||
            old["configured"].as<bool>() != !password.isEmpty()) {
          continue;
        }
        auto networks = r["config"]["wifi"].to<JsonArray>();
        auto passwords = r["wifi"].to<JsonObject>();
        if (!ssid.isEmpty()) {
          auto network = networks.add<JsonObject>();
          network["ssid"] = ssid;
          network["configured"] = !password.isEmpty();
          passwords[ssid] = password;
        }
        r["config"]["schemaVersion"] = 3;
      }
      if (r["config"]["schemaVersion"] == 3) {
        if (!validConfig(r["config"], device, true, true)) {
          continue;
        }
        migrateActions(r["config"]);
      }
      if (!validConfig(r["config"], device, false, true)) {
        continue;
      }
      // Drop retired actions from saved profiles without changing the other mappings.
      for (auto profile : r["config"]["profiles"].as<JsonArray>()) {
        for (const char *event : {"previous", "next"}) {
          auto actions = profile[event].as<JsonArray>();
          for (size_t i = actions.size(); i > 0; --i) {
            if (actions[i - 1]["type"] == "propresenter") {
              actions.remove(i - 1);
            }
          }
        }
      }
      bool validPairs = true;
      for (auto p : r["config"]["peers"].as<JsonArrayConst>()) {
        if (!hex(r["pairs"][p["deviceId"].as<String>()].as<String>(), 64)) {
          validPairs = false;
        }
      }
      if (!r["owner"].is<const char *>() ||
          !(r["owner"] == "" || hex(r["owner"].as<String>(), 64)) ||
          !r["wifi"].is<JsonObjectConst>() || r["wifi"].size() != r["config"]["wifi"].size()) {
        validPairs = false;
      }
      for (auto network : r["config"]["wifi"].as<JsonArrayConst>()) {
        JsonVariantConst password = r["wifi"][network["ssid"].as<const char *>()];
        if (!text(password, 0, 63) ||
            (!password.as<String>().isEmpty() && !text(password, 8, 63)) ||
            network["configured"].as<bool>() != !password.as<String>().isEmpty()) {
          validPairs = false;
        }
      }
      if (r["pairs"].as<JsonObjectConst>().size() != r["config"]["peers"].size()) {
        validPairs = false;
      }
      if (!r["receipts"].isNull() && !r["receipts"].is<JsonArrayConst>()) {
        validPairs = false;
      }
      if (r["receipts"].size() > 1) {
        validPairs = false;
      }
      for (auto receipt : r["receipts"].as<JsonArrayConst>()) {
        if (!hasOnlyKeys(receipt, {"controllerId", "pairId", "transactionId", "requestDigest",
                                   "revision"}) ||
            receipt.as<JsonObjectConst>().size() != 5 ||
            !hex(receipt["controllerId"].as<String>(), 12) ||
            !hex(receipt["pairId"].as<String>(), 16) ||
            !hex(receipt["transactionId"].as<String>(), 32) ||
            !hex(receipt["requestDigest"].as<String>(), 64) ||
            !receipt["revision"].is<uint32_t>() || receipt["revision"].as<uint32_t>() > rev) {
          validPairs = false;
        }
      }
      if (!validPairs) {
        continue;
      }
      if (!r["cloud"].isNull() &&
          (!hasOnlyKeys(r["cloud"], {"room", "token"}) || r["cloud"].size() != 2 ||
           !hex(r["cloud"]["room"].as<String>(), 32) ||
           !hex(r["cloud"]["token"].as<String>(), 64))) {
        continue;
      }
      if (!r["radioKey"].isNull() &&
          (!text(r["radioKey"], 64, 64) || !validRadioKey(r["radioKey"].as<String>()))) {
        continue;
      }
      radio_broadcast::Keyring keys;
      keys.shared = radio_broadcast::Key::fromHex(r["radioKey"] | "");
      auto saved = r["radioTx"].as<JsonObjectConst>();
      if (!r["radioTx"].isNull() && !saved) {
        continue;
      }
      for (JsonPairConst item : saved) {
        const char *id = item.key().c_str();
        auto tx = item.value();
        if (item.key().size() != 12 || !hex(String(id), 12) || device == id ||
            !hasOnlyKeys(tx, {"key", "longRange"}) || !tx["longRange"].is<bool>() ||
            !text(tx["key"], 64, 64) ||
            !keys.put(strtoull(id, nullptr, 16), radio_broadcast::Key::fromHex(tx["key"] | ""),
                      tx["longRange"].as<bool>())) {
          validPairs = false;
          break;
        }
      }
      if (!validPairs) {
        continue;
      }
      if (!found || rev > highest) {
        radioKeys = keys;
        committed.set(r["config"]);
        owner = r["owner"].as<String>();
        wifi.set(r["wifi"]);
        pairs.set(r["pairs"]);
        receipts.set(r["receipts"]);
        cloud.set(r["cloud"]);
        highest = rev;
        found = true;
        activeSlot = slot[0];
      }
    }
    n.end();
    recoveryRequired = readFailed || unsupported || (present && !found);
    if (kFirmwareRole && found && committed["role"] != kFirmwareRole) {
      committed["role"] = kFirmwareRole;
      // Keep the newest saved record; incompatible topology needs recovery,
      // never an older record or silently removed receiver relationships.
      recoveryRequired |= !validConfig(committed, device);
      if (!recoveryRequired) {
        uint32_t revision = committed["revision"];
        if (revision >= UINT32_MAX - 1) {
          recoveryRequired = true;
        } else {
          committed["revision"] = revision + 1;
          recoveryRequired = !save(committed, owner, wifi, pairs, &receipts);
        }
      }
    }
    if (recoveryRequired) {
      defaults(committed, initialDeviceName);
      owner = "";
      wifi.to<JsonObject>();
      pairs.clear();
      radioKeys = {};
      receipts.clear();
      cloud.clear();
    }
  }
  String applyDigest(JsonVariantConst request) {
    JsonDocument normalized;
    normalized["domain"] = "UC-APPLY-2";
    normalized["transactionId"] = request["transactionId"];
    normalized["session"] = request["session"];
    normalized["expectedRevision"] = request["expectedRevision"];
    String bytes;
    serializeJson(normalized, bytes);
    return digest(bytes);
  }
  void reply(uint32_t id, bool ok, const char *code = nullptr,
             JsonVariantConst result = JsonVariantConst()) {
    JsonDocument d;
    d["v"] = 2;
    d["id"] = id;
    d["ok"] = ok;
    if (ok) {
      if (result.isNull()) {
        d["result"].to<JsonObject>();
      } else {
        d["result"] = result;
      }
    } else {
      d["error"]["code"] = code;
      d["error"]["message"] = code;
    }
    if (measureJson(d) > kConfigMaxMessage) {
      d.clear();
      d["v"] = 2;
      d["id"] = id;
      d["ok"] = false;
      d["error"]["code"] = "TOO_LARGE";
      d["error"]["message"] = "TOO_LARGE";
    }
    response = "";
    serializeJson(d, response);
  }
  void fail(uint32_t id, const char *code) { reply(id, false, code); }
  bool secret(JsonVariantConst s, String &target, bool isPair) {
    if (!hasOnlyKeys(s, {"op", "value"})) {
      return false;
    }
    String op = s["op"].as<String>();
    if (op == "keep" && s.as<JsonObjectConst>().size() == 1) {
      return true;
    }
    if (op == "clear" && s.as<JsonObjectConst>().size() == 1) {
      target = "";
      return true;
    }
    if (op != "replace" || s.as<JsonObjectConst>().size() != 2 ||
        !text(s["value"], isPair ? 64 : 8, isPair ? 64 : 63)) {
      return false;
    }
    String v = s["value"].as<String>();
    if (isPair && !hex(v, 64)) {
      return false;
    }
    target = v;
    return true;
  }
  void sendStatus(uint32_t id) {
    JsonDocument replyBody;
    replyBody["deviceId"] = device;
#if defined(CLIKKA_TBEAM_SUPREME)
    replyBody["boardId"] = "tbeam_supreme_sx1262";
#else
    replyBody["boardId"] = "thinknode_m5";
#endif
    replyBody["firmwareVersion"] = version;
    replyBody["schemaVersion"] = kConfigSchemaVersion;
    replyBody["protocolVersion"] = 2;
    replyBody["revision"] = committed["revision"];
    replyBody["setup"] = setup;
    replyBody["editing"] = editing;
    replyBody["claimed"] = !owner.isEmpty();
    replyBody["recoveryRequired"] = recoveryRequired;
    replyBody["cloud"]["room"] = cloud["room"] | "";
    replyBody["cloud"]["configured"] = !cloud["token"].isNull();
    if (hooks.cloudStatus) {
      hooks.cloudStatus(replyBody["cloud"].as<JsonObject>());
    }
    auto c = replyBody["capabilities"].to<JsonObject>();
    c["ble_config"] = false;
    c["serial_config"] = true;
    c["cloud_output"] = true;
    if (kFirmwareRole) {
      c["fixed_role"] = kFirmwareRole;
    }
    c["lan_config"] = false;
    c["setup_hotspot"] = false;
#if defined(CLIKKA_TBEAM_SUPREME)
    c["native_usb"] = true;
    c["physical_recovery"] = false;
#else
    c["native_usb"] = false;
    c["physical_recovery"] = true;
    c["backlight"] = true;
#endif
    c["maxProfiles"] = 4;
    c["maxActionsPerEvent"] = 8;
    c["remote_config"] = false;
    c["broadcast_radio"] = true;
    c["radio_hmac"] = true;
    c["radio_band"] = true;
    c["radio_pairing"] = hooks.radioPairingActive != nullptr;
    bool rx = committed["role"] == "rx";
    replyBody["radioKeyConfigured"] = radioKeys.shared.valid() || (rx && radioKeys.count);
    if (rx) {
      c["radio_listen_all"] = true;
      replyBody["radioTransmitterCount"] = radioKeys.count;
      c["maxRadioTransmitters"] = radio_broadcast::Capacity - unsigned(radioKeys.shared.valid());
    }
    c["maxReceivers"] = 8;
    c["ota_session"] = !remoteContext && hooks.openUpdates != nullptr;
    replyBody["remoteEditing"] = editRemote && editing;
    replyBody["remotePending"] = remotePending;
    auto outputs = c["outputs"].to<JsonArray>();
    for (auto s : {"lora", "usb_companion", "ble_keyboard", "ble_midi", "osc_udp", "udp", "tcp", "cloud", "lan"}) {
      outputs.add(s);
    }
    reply(id, true, nullptr, replyBody.as<JsonVariantConst>());
  }

  void configureCloud(uint32_t id, JsonDocument &request) {
    JsonDocument replyBody;
    if (editing) {
      fail(id, "BUSY");
      return;
    }
    String room = request["room"].as<String>(), token = request["token"].as<String>();
    bool clear = request["room"] == "" && request["token"] == "";
    if (committed["role"] != "tx" || (!clear && (!hex(room, 32) || !hex(token, 64))) ||
        committed["revision"].as<uint32_t>() >= UINT32_MAX - 1) {
      fail(id, "INVALID");
      return;
    }
    if (clear && hooks.clearCloudAccount && !hooks.clearCloudAccount()) {
      fail(id, "PERSIST_FAILED");
      return;
    }
    JsonDocument next, connection;
    next.set(committed);
    next["revision"] = committed["revision"].as<uint32_t>() + 1;
    if (!clear) {
      connection["room"] = room;
      connection["token"] = token;
    }
    if (hooks.pauseOutput) {
      hooks.pauseOutput(true);
    }
    bool saved = save(next, owner, wifi, pairs, nullptr, &connection);
    if (saved) {
      committed.set(next);
      cloud.set(connection);
      if (hooks.changed) {
        hooks.changed();
      }
    }
    if (hooks.pauseOutput) {
      hooks.pauseOutput(setup || recoveryRequired);
    }
    if (!saved) {
      fail(id, "PERSIST_FAILED");
      return;
    }
    replyBody["room"] = room;
    replyBody["configured"] = !clear;
    reply(id, true, nullptr, replyBody.as<JsonVariantConst>());
    dirtyStatus = true;
  }

  void requestUpdates(uint32_t id) {
    JsonDocument replyBody;
    if (editing || remotePending || !remoteEditSession.isEmpty() || !cancelSession.isEmpty()) {
      fail(id, "BUSY");
      return;
    }
    if (!hooks.openUpdates) {
      fail(id, "UNSUPPORTED");
      return;
    }
    if (!hooks.openUpdates()) {
      fail(id, "BUSY");
      return;
    }
    replyBody["requested"] = true;
    reply(id, true, nullptr, replyBody.as<JsonVariantConst>());
  }

  void beginEdit(uint32_t id) {
    JsonDocument replyBody;
    if (editing) {
      fail(id, "BUSY");
      return;
    }
    editing = true;
    editAt = millis();
    editRemote = remoteContext;
    editSerial = serialContext;
    session = randomHex(8);
    staged.set(committed);
    stagedWifi.set(wifi);
    stagedPairs.set(pairs);
    stagedRadioKeys = radioKeys;
    if (hooks.pauseOutput) {
      hooks.pauseOutput(true);
    }
    dirtyStatus = true;
    replyBody["session"] = session;
    replyBody["config"] = committed;
    replyBody["expiresIn"] = 120;
    reply(id, true, nullptr, replyBody.as<JsonVariantConst>());
  }

  void revokeOwner(uint32_t id) {
    if (committed["revision"].as<uint32_t>() >= UINT32_MAX - 1) {
      fail(id, "INVALID");
      return;
    }
    JsonDocument next;
    next.set(committed);
    next["revision"] = committed["revision"].as<uint32_t>() + 1;
    if (!save(next, "", wifi, pairs)) {
      fail(id, "PERSIST_FAILED");
      return;
    }
    committed.set(next);
    owner = "";
    stopEdit();
    setup = false;
    if (hooks.pauseOutput) {
      hooks.pauseOutput(false);
    }
    dirtyStatus = true;
    if (hooks.clearBonds) {
      hooks.clearBonds();
    }
    reply(id, true);
  }

  bool prepareWifiSecrets(JsonDocument &request, JsonDocument &candidateWifi) {
    auto passwords = candidateWifi.to<JsonObject>();
    auto operations = request["secrets"]["wifi"].as<JsonArrayConst>();
    auto networks = request["config"]["wifi"].as<JsonArrayConst>();
    if (!operations || operations.size() != networks.size()) {
      return false;
    }
    for (size_t index = 0; index < networks.size(); ++index) {
      auto network = networks[index];
      auto operation = operations[index];
      String ssid = network["ssid"].as<String>();
      if (!hasOnlyKeys(operation, {"ssid", "op", "value"}) || operation["ssid"] != ssid ||
          (operation["op"] == "keep" && wifi[ssid].isNull())) {
        return false;
      }
      JsonDocument action;
      action.set(operation);
      action.remove("ssid");
      String password = wifi[ssid] | "";
      if (!secret(action.as<JsonVariantConst>(), password, false) ||
          network["configured"].as<bool>() != !password.isEmpty()) {
        return false;
      }
      passwords[ssid] = password;
    }
    return true;
  }

  bool preparePairSecrets(JsonDocument &request, JsonDocument &candidatePairs) {
    candidatePairs.set(pairs);
    JsonDocument seen;
    for (auto operation : request["secrets"]["pairs"].as<JsonArrayConst>()) {
      String peerId = operation["deviceId"].as<String>();
      if (!hasOnlyKeys(operation, {"deviceId", "op", "value"}) || !hex(peerId, 12) ||
          seen[peerId].as<bool>() || (remoteContext && operation["op"] != "keep")) {
        return false;
      }
      bool known = false;
      for (auto p : committed["peers"].as<JsonArrayConst>()) {
        if (p["deviceId"] == peerId) {
          known = true;
        }
      }
      for (auto p : request["config"]["peers"].as<JsonArrayConst>()) {
        if (p["deviceId"] == peerId) {
          known = true;
        }
      }
      if (!known) {
        return false;
      }
      seen[peerId] = true;
      JsonDocument op;
      op.set(operation);
      op.remove("deviceId");
      String value = String(candidatePairs[peerId] | "");
      if (!secret(op.as<JsonVariantConst>(), value, true)) {
        return false;
      }
      if (value.isEmpty()) {
        candidatePairs.remove(peerId);
      } else {
        candidatePairs[peerId] = value;
      }
    }
    size_t count = 0;
    for (auto p : request["config"]["peers"].as<JsonArrayConst>()) {
      String peerId = p["deviceId"].as<String>();
      if (!hex(candidatePairs[peerId].as<String>(), 64)) {
        return false;
      }
      count++;
    }
    for (auto p : candidatePairs.as<JsonObjectConst>()) {
      for (auto other : candidatePairs.as<JsonObjectConst>()) {
        if (strcmp(p.key().c_str(), other.key().c_str()) && p.value() == other.value()) {
          return false;
        }
      }
    }
    if (candidatePairs.as<JsonObjectConst>().size() != count) {
      return false;
    }
    return true;
  }

  void validateEdit(uint32_t id, JsonDocument &request) {
    JsonDocument replyBody;
#if defined(CLIKKA_TBEAM_SUPREME)
    if (request["config"]["backlight"].is<JsonVariantConst>()) {
      fail(id, "INVALID");
      return;
    }
#endif
    if ((kFirmwareRole && request["config"]["role"] != kFirmwareRole) ||
        !validConfig(request["config"], device) ||
        request["config"]["revision"] != committed["revision"] ||
        !hasOnlyKeys(request["secrets"], {"wifi", "pairs", "radioKey"}) ||
        !request["secrets"]["wifi"].is<JsonArrayConst>() ||
        !request["secrets"]["pairs"].is<JsonArrayConst>()) {
      fail(id, "INVALID");
      return;
    }
    if (remoteContext && (request["config"]["role"] != committed["role"] ||
                          request["config"]["backlight"] != committed["backlight"] ||
                          request["config"]["radio"] != committed["radio"] ||
                          request["config"]["radioBand"] != committed["radioBand"] ||
                          request["config"]["peers"].as<JsonVariantConst>() !=
                              committed["peers"].as<JsonVariantConst>() ||
                          request["config"]["activePeer"] != committed["activePeer"])) {
      fail(id, "REMOTE_DENIED");
      return;
    }
    auto candidateKeys = radioKeys;
    String candidateKey = keyHex(radioKeys.shared);
    auto secrets = request["secrets"].as<JsonObjectConst>();
    if (secrets["radioKey"].is<JsonVariantConst>() &&
        (!serialContext || !secret(secrets["radioKey"], candidateKey, true) ||
         (!candidateKey.isEmpty() && !validRadioKey(candidateKey)))) {
      fail(id, "INVALID");
      return;
    }
    // Keep/omission preserves every direct binding. Explicit USB provisioning
    // replaces the entire radio trust set, including on devices with older keys.
    if (secrets["radioKey"]["op"] == "clear" || secrets["radioKey"]["op"] == "replace") {
      candidateKeys = {};
      candidateKeys.shared = radio_broadcast::Key::fromHex(candidateKey.c_str());
    }
    JsonDocument candidateWifi, candidatePairs;
    if (!prepareWifiSecrets(request, candidateWifi) ||
        !preparePairSecrets(request, candidatePairs)) {
      fail(id, "INVALID");
      return;
    }
    JsonDocument candidate;
    candidate.set(request["config"]);
    // Older clients may omit the optional band. Never silently retune a saved EU device.
    if (!candidate["radioBand"].is<int>() && committed["radioBand"] == 868) {
      candidate["radioBand"] = 868;
    }
    if (candidate["radioBand"] == 915) candidate.remove("radioBand");
    candidate["revision"] = committed["revision"].as<uint32_t>() + 1;
    if (storedRecord(candidate, owner, candidateWifi, candidatePairs, nullptr, nullptr,
                     &candidateKeys).length() > kConfigMaxMessage) {
      fail(id, "TOO_LARGE");
      return;
    }
    staged.set(candidate);
    stagedWifi.set(candidateWifi);
    stagedPairs.set(candidatePairs);
    stagedRadioKeys = candidateKeys;
    replyBody["valid"] = true;
    reply(id, true, nullptr, replyBody.as<JsonVariantConst>());
  }

  void applyEdit(uint32_t id, JsonDocument &request) {
    JsonDocument replyBody;
    if (!request["expectedRevision"].is<uint32_t>() ||
        request["expectedRevision"] != committed["revision"]) {
      fail(id, "STALE_REVISION");
      return;
    }
    uint32_t revision = committed["revision"];
    if (revision >= UINT32_MAX - 1) {
      fail(id, "INVALID");
      return;
    }
    staged["revision"] = revision + 1;
    JsonDocument history;
    history.set(receipts);
    if (remoteContext) {
      auto list = history.as<JsonArray>();
      if (list.isNull()) {
        list = history.to<JsonArray>();
      }
      if (list.size() >= 1) {
        list.remove(0);
      }
      auto receipt = list.add<JsonObject>();
      receipt["controllerId"] = contextPeer;
      receipt["pairId"] = committed["peers"][0]["pairId"];
      receipt["transactionId"] = request["transactionId"];
      receipt["requestDigest"] = applyDigest(request.as<JsonVariantConst>());
      receipt["revision"] = revision + 1;
    }
    if (!save(staged, owner, stagedWifi, stagedPairs, &history, nullptr, &stagedRadioKeys)) {
      staged["revision"] = revision;
      fail(id, "PERSIST_FAILED");
      return;
    }
    committed.set(staged);
    receipts.set(history);
    wifi.set(stagedWifi);
    pairs.set(stagedPairs);
    radioKeys = stagedRadioKeys;
    stopEdit();
    replyBody["revision"] = committed["revision"];
    if (remoteContext) {
      replyBody["transactionId"] = request["transactionId"];
    }
    reply(id, true, nullptr, replyBody.as<JsonVariantConst>());
    if (hooks.changed) {
      hooks.changed();
    }
    dirtyStatus = true;
  }

  void handle(const uint8_t *payload, size_t length) {
    JsonDocument request;
    uint32_t id = 0;
    if (!configUtf8(payload, length)) {
      fail(0, "INVALID");
      return;
    }
    if (deserializeJson(request, payload, length, DeserializationOption::NestingLimit(12))) {
      fail(0, "INVALID");
      return;
    }
    if (!request["id"].is<uint32_t>() || (id = request["id"]) == 0 || id > 2147483647 ||
        !request["v"].is<int>() || request["v"] != 2 || !text(request["op"], 1, 16)) {
      fail(id, "INVALID");
      return;
    }
    String op = request["op"].as<String>();
#if !defined(UC_CONFIG_HOST_TEST)
    Serial.printf("Config request: %s id=%lu\n", op.c_str(), (unsigned long)id);
#endif
    if (!validRequestFields(op, request.as<JsonVariantConst>())) {
      fail(id, "INVALID");
      return;
    }
    if (remoteContext &&
        (!oneOf(op, {"status", "read", "begin", "validate", "apply", "cancel", "result"}) ||
         committed["role"] != "rx" || committed["peers"].size() != 1 ||
         committed["peers"][0]["deviceId"] != contextPeer ||
         committed["peers"][0]["adminAuthorized"] != true)) {
      fail(id, "REMOTE_DENIED");
      return;
    }
    if (remoteContext || op == "receiver") {
      fail(id, "UNSUPPORTED");
      return;
    }
    if (op == "status") {
      sendStatus(id);
      return;
    }
    if (recoveryRequired) {
      fail(id, "RECOVERY_REQUIRED");
      return;
    }
    if (!setup && !remoteContext && !serialContext) {
      fail(id, "SETUP_REQUIRED");
      return;
    }
    if (!serialContext) {
      fail(id, "UNAUTHORIZED");
      return;
    }
    if (op == "code" || op == "authorize" || op == "claim" || op == "recover") {
      fail(id, "UNSUPPORTED");
      return;
    }
    if (op != "read" && ((hooks.radioPairingActive && hooks.radioPairingActive()) ||
                         (hooks.updatesActive && hooks.updatesActive()))) {
      fail(id, "BUSY");
      return;
    }
    if (op == "cloud") {
      configureCloud(id, request);
      return;
    }
    if (op == "updates") {
      requestUpdates(id);
      return;
    }
    if (op == "read") {
      JsonDocument replyBody;
      replyBody["config"] = committed;
      reply(id, true, nullptr, replyBody.as<JsonVariantConst>());
      return;
    }
    if (op == "begin") {
      beginEdit(id);
      return;
    }
    if (op == "revoke") {
      revokeOwner(id);
      return;
    }
    // Receipt lookups belong to the historical remote protocol. Only USB reaches this point.
    if (op == "result") {
      fail(id, "INVALID");
      return;
    }
    if (!oneOf(op, {"validate", "apply", "cancel"})) {
      fail(id, "UNSUPPORTED");
      return;
    }
    if (!editing || request["session"] != session || editSerial != serialContext ||
        editRemote != remoteContext) {
      fail(id, "SESSION_EXPIRED");
      return;
    }
    if (op == "cancel") {
      stopEdit();
      reply(id, true);
      return;
    }
    if (op == "validate") {
      validateEdit(id, request);
      return;
    }
    applyEdit(id, request);
  }
};
bool ConfigService::begin(const String &device, const String &version, ConfigHooks hooks,
                          const String &defaultDeviceName) {
  if (impl_ || !hex(device, 12)) {
    return false;
  }
  impl_ = new Impl();
  auto &i = *impl_;
  i.device = device;
  i.version = version;
  i.hooks = hooks;
  char suffix[5];
  snprintf(suffix, sizeof(suffix), "%04X", unsigned(strtoul(device.c_str() + 8, nullptr, 16)));
  i.initialDeviceName = defaultDeviceName.isEmpty() ? String(suffix) : defaultDeviceName;
  i.load();
  if (i.recoveryRequired && i.hooks.pauseOutput) {
    i.hooks.pauseOutput(true);
  }
  return true;
}
void ConfigService::poll() {
  if (!impl_) {
    return;
  }
  auto &i = *impl_;
  uint32_t now = millis();
  if (i.setup && now - i.setupAt >= i.setupDuration) {
    exitSetup();
  }
  if (i.editing && uint32_t(now - i.editAt) >= 120000) {
    i.stopEdit();
  }
  if (i.dirtyStatus) {
    i.dirtyStatus = false;
    if (i.hooks.statusChanged) {
      i.hooks.statusChanged(status());
    }
  }
}
void ConfigService::enterSetup(uint32_t duration) {
  if (!impl_) {
    return;
  }
  auto &i = *impl_;
  i.stopEdit();
  i.setup = true;
  i.setupAt = millis();
  i.setupDuration = min(duration, (uint32_t)120000);
  i.passkey = 100000 + esp_random() % 900000;
  i.dirtyStatus = true;
  if (i.hooks.pauseOutput) {
    i.hooks.pauseOutput(true);
  }
}
void ConfigService::exitSetup() {
  if (!impl_) {
    return;
  }
  auto &i = *impl_;
  i.setup = false;
  if (!i.editRemote) {
    i.stopEdit();
  }
  i.scheduleRemoteCancellation();
  i.remotePending = false;
  i.remotePayload = "";
  i.dirtyStatus = true;
  if (i.hooks.pauseOutput) {
    i.hooks.pauseOutput(i.editing || i.recoveryRequired);
  }
}
const JsonDocument &ConfigService::settings() const {
  return impl_->committed;
}
ConfigStatus ConfigService::status() const {
  ConfigStatus s;
  if (impl_) {
    s.setup = impl_->setup;
    s.editing = impl_->editing;
    s.remoteEditing = impl_->editing && impl_->editRemote;
    s.remotePending = impl_->remotePending;
    s.remoteDeviceId = impl_->remotePeer;
    s.claimed = !impl_->owner.isEmpty();
    s.recoveryRequired = impl_->recoveryRequired;
    s.revision = impl_->committed["revision"];
    s.passkey = impl_->passkey;
    s.deviceId = impl_->device;
  }
  return s;
}
bool ConfigService::outputPaused() const {
  return impl_ && (impl_->editing || impl_->setup || impl_->recoveryRequired);
}
String ConfigService::wifiPassword(const String &ssid) const {
  if (!impl_) {
    return String();
  }
  String name = ssid.isEmpty() ? impl_->committed["wifi"][0]["ssid"].as<String>() : ssid;
  return impl_->wifi[name] | "";
}
String ConfigService::cloudRoom() const {
  return impl_ ? String(impl_->cloud["room"] | "") : String();
}
String ConfigService::cloudToken() const {
  return impl_ ? String(impl_->cloud["token"] | "") : String();
}
String ConfigService::radioKeyHex() const {
  return impl_ ? keyHex(impl_->radioKeys.shared) : String();
}
const radio_broadcast::Keyring &ConfigService::radioKeys() const {
  return impl_->radioKeys;
}
bool ConfigService::setBacklight(bool enabled) {
#if defined(CLIKKA_TBEAM_SUPREME)
  return false;
#else
  if (!impl_ || outputPaused()) {
    return false;
  }
  auto &i = *impl_;
  if ((i.committed["backlight"] | false) == enabled) {
    return true;
  }
  uint32_t revision = i.committed["revision"];
  if (revision >= UINT32_MAX - 1) {
    return false;
  }
  JsonDocument next;
  next.set(i.committed);
  next["backlight"] = enabled;
  next["revision"] = revision + 1;
  if (next.overflowed() || !i.save(next, i.owner, i.wifi, i.pairs)) {
    return false;
  }
  i.committed.set(next);
  i.dirtyStatus = true;
  return true;
#endif
}
bool ConfigService::saveRadioGroup(const String &key, bool longRange, uint64_t transmitter) {
  if (!impl_ || outputPaused() || !validRadioKey(key) ||
      !impl_->hooks.radioPairingActive || !impl_->hooks.radioPairingActive()) {
    return false;
  }
  auto &i = *impl_;
  const char *preset = longRange ? "long_range" : "balanced";
  auto keys = i.radioKeys;
  auto material = radio_broadcast::Key::fromHex(key.c_str());
  if (i.committed["role"] == "rx") {
    if (!transmitter || transmitter == strtoull(i.device.c_str(), nullptr, 16)) {
      return false;
    }
    // Only adopt a TX preset when it is the sole source. Adding a second TX
    // must never tune the radio away from the others.
    const auto *existing = keys.find(transmitter);
    if (keys.shared.valid() || keys.count > 1 || (keys.count && !existing)) {
      preset = i.committed["radio"] == "long_range" ? "long_range" : "balanced";
    }
    if (existing && existing->longRange == longRange && equalSecret(keyHex(existing->key), key) &&
        i.committed["radio"] == preset) {
      return true;
    }
    if (!keys.put(transmitter, material, longRange)) {
      return false;
    }
  } else {
    if (transmitter) {
      return false;
    }
    if (equalSecret(keyHex(keys.shared), key) && i.committed["radio"] == preset) {
      return true;
    }
    keys.shared = material;
  }
  uint32_t revision = i.committed["revision"];
  if (revision >= UINT32_MAX - 1) {
    return false;
  }
  JsonDocument next;
  next.set(i.committed);
  next["radio"] = preset;
  next["revision"] = revision + 1;
  if (next.overflowed() || !i.save(next, i.owner, i.wifi, i.pairs, nullptr, nullptr, &keys)) {
    return false;
  }
  i.committed.set(next);
  i.radioKeys = keys;
  i.dirtyStatus = true;
  if (i.hooks.changed) {
    i.hooks.changed();
  }
  return true;
}
String ConfigService::pairKeyHex(const String &peerId) const {
  if (!impl_) {
    return String();
  }
  String target = peerId;
  if (target.isEmpty()) {
    target = impl_->committed["peers"][impl_->committed["activePeer"].as<unsigned>()]["deviceId"]
                 .as<String>();
  }
  return String(impl_->pairs[target] | "");
}
bool ConfigService::takeRemoteRequest(String &receiverId, String &request, uint32_t &correlation) {
  if (!impl_ || !impl_->remotePending || impl_->remoteTaken) {
    return false;
  }
  auto &i = *impl_;
  receiverId = i.remotePeer;
  request = i.remotePayload;
  correlation = i.remoteId;
  i.remoteTaken = true;
  return true;
}
void ConfigService::setRemoteTransportAvailable(bool available) {
  if (impl_) {
    impl_->remoteAvailable = available;
  }
}
bool ConfigService::takeRemoteCancellation(String &peer, String &session) {
  if (!impl_ || impl_->cancelSession.isEmpty()) {
    return false;
  }
  peer = impl_->cancelPeer;
  session = impl_->cancelSession;
  impl_->cancelPeer = "";
  impl_->cancelSession = "";
  return true;
}
void ConfigService::noteRemoteProgress(const String &peerId) {
  if (!impl_) {
    return;
  }
  auto &i = *impl_;
  uint32_t now = millis();
  if (i.remotePending && i.remotePeer == peerId) {
    i.remoteProgressAt = now;
    if (i.setup) {
      i.setupAt = now;
      i.setupDuration = 120000;
    }
  }
  if (i.editing && i.editRemote && i.committed["peers"][0]["deviceId"] == peerId) {
    i.editAt = now;
  }
}
bool ConfigService::remoteRequestActive(uint32_t correlation) const {
  return impl_ && impl_->remotePending && (!correlation || correlation == impl_->remoteId);
}
void ConfigService::completeRemoteRequest(uint32_t correlation, const String &response) {
  if (!impl_ || !impl_->remotePending || correlation != impl_->remoteId) {
    return;
  }
  auto &i = *impl_;
  JsonDocument received, result;
  if (response.length() > kConfigMaxMessage || deserializeJson(received, response) ||
      received["v"] != 2 || received["id"] != correlation || !received["ok"].is<bool>()) {
    i.fail(i.remoteLogicalId, "REMOTE_UNAVAILABLE");
  } else {
    if (received["ok"] == true && i.remoteOperation == "begin" &&
        hex(received["result"]["session"].as<String>(), 16)) {
      i.remoteEditPeer = i.remotePeer;
      i.remoteEditSession = received["result"]["session"].as<String>();
    }
    if (received["ok"] == true && (i.remoteOperation == "apply" || i.remoteOperation == "cancel")) {
      i.remoteEditPeer = "";
      i.remoteEditSession = "";
    }
    result["deviceId"] = i.remotePeer;
    result["response"] = received;
    i.reply(i.remoteLogicalId, true, nullptr, result.as<JsonVariantConst>());
  }
  i.remotePending = false;
  i.remotePayload = "";
}
String ConfigService::processRemoteRequest(const String &controllerId, const String &request) {
  if (!impl_) {
    return String();
  }
  auto &i = *impl_;
  String saved = i.response;
  i.remoteContext = true;
  i.contextPeer = controllerId;
  if (request.length() > kConfigMaxMessage) {
    i.fail(0, "TOO_LARGE");
  } else {
    i.handle((const uint8_t *)request.c_str(), request.length());
  }
  String result = i.response;
  JsonDocument decoded;
  if (!deserializeJson(decoded, result) && decoded["ok"] == true && i.editing && i.editRemote) {
    i.editAt = millis();
  }
  i.response = saved;
  i.remoteContext = false;
  i.contextPeer = "";
  return result;
}
String ConfigService::processSerialRequest(const String &request) {
  if (!impl_) {
    return "";
  }
  auto &i = *impl_;
  String saved = i.response;
  i.serialContext = true;
  if (request.length() > kConfigMaxMessage) {
    i.fail(0, "TOO_LARGE");
  } else {
    i.handle((const uint8_t *)request.c_str(), request.length());
  }
  String result = i.response;
  i.response = saved;
  i.serialContext = false;
  return result;
}
bool ConfigService::factoryReset() {
  if (!impl_) {
    return false;
  }
  Preferences n;
  if (!n.begin("uc-config", false)) {
    return false;
  }
  bool ok = n.clear();
  n.end();
  if (!ok) {
    return false;
  }
  auto &i = *impl_;
  i.stopEdit();
  defaults(i.committed, i.initialDeviceName);
  i.owner = "";
  i.wifi.to<JsonObject>();
  i.pairs.clear();
  i.radioKeys = {};
  i.receipts.clear();
  i.cloud.clear();
  i.activeSlot = 0;
  i.recoveryRequired = false;
  i.remotePending = false;
  i.remotePayload = "";
  i.remoteEditSession = "";
  i.cancelSession = "";
  i.cancelPeer = "";
  i.response = "";
  if (i.hooks.clearBonds) {
    i.hooks.clearBonds();
  }
  enterSetup();
  if (i.hooks.changed) {
    i.hooks.changed();
  }
  return true;
}
} // namespace uc
