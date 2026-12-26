#include "lan_output.h"
#include "board_pins.h"
#include "config_service.h"
#include "ble_name.h"
#include "device_ui.h"
#include "ota_update.h"
#include "outputs.h"
#include "cloud_output.h"
#include "radio_broadcast.h"
#include "radio_counters.h"
#include "radio_channel.h"
#include "radio_pairing.h"
#include "reset_journal.h"
#include <Arduino.h>
#include <BLEDevice.h>
#include <RadioLib.h>
#include <SPI.h>
#include <Wire.h>
#include <WiFi.h>
#include <Preferences.h>
#include <esp_mac.h>
#include <esp_random.h>
#include <esp_timer.h>
#if defined(CLIKKA_TBEAM_SUPREME)
#include "tbeam_supreme.h"
#endif

extern "C" bool verifyRollbackLater() {
  return true;
}
static SX1262 radio =
    new Module(pins::RadioSelect, pins::RadioInterrupt, pins::RadioReset, pins::RadioBusy);
static device_ui::Controller ui;
static device_ui::Snapshot snapshot;
static radio_broadcast::Listener listener;
static uint64_t displayedTx = 0;
static radio_broadcast::Key radioKey;
static radio_pairing::Session pairing;
static bool displayReady = false;
static bool bootReserved = false;
static bool radioKeyLoaded = false;
static bool pairingFull = false;
static bool isTransmitter = true;
static bool hasDirectOutput = false;
static bool usbCues = false;
static bool radioReady = false;
static bool transmitting = false;
static bool configPaused = true;
static bool settingsChanged = false;
static bool updateScreenRequested = false;
static volatile bool radioInterruptPending = false;
static uint64_t deviceId = 0;
static uint16_t bluetoothSuffix = 0;
static uint32_t bootId = 0, sequence = 0, transmitStartedAt = 0, transmitAirtimeMs = 0,
                lastBroadcastAt = 0;
static unsigned profileIndex = 0;
static radio_channel::Channel configuredChannel{};
static radio_channel::Airtime euAirtime;
static void IRAM_ATTR radioInterrupt() {
  radioInterruptPending = true;
}
#if !defined(CLIKKA_TBEAM_SUPREME)
static bool writeExpanderRegister(uint8_t reg, uint8_t value) {
  Wire1.beginTransmission(0x18);
  Wire1.write(reg);
  Wire1.write(value);
  return Wire1.endTransmission() == 0;
}
#endif
static JsonObjectConst activeProfile() {
  return uc::configService.settings()["profiles"][profileIndex].as<JsonObjectConst>();
}
static device_ui::Outcome displayOutcome(outputs::Result result) {
  using device_ui::Outcome;
  switch (result) {
  case outputs::Result::Pending:
    return Outcome::Pending;
  case outputs::Result::Submitted:
    return Outcome::Submitted;
  case outputs::Result::Sent:
    return Outcome::Sent;
  case outputs::Result::Unknown:
    return Outcome::Unknown;
  case outputs::Result::Rejected:
    return Outcome::Rejected;
  }
  return Outcome::Rejected;
}
static bool paused() {
  return pairing.active() || ota_update::enabled() || configPaused || uc::configService.outputPaused() ||
         ui.cuesPaused();
}
static bool canOpenUpdates() {
  const auto status = uc::configService.status();
  return displayReady && !ota_update::enabled() && !pairing.active() && !transmitting &&
         !outputs::busy() && !status.editing && !status.remotePending &&
         !status.remoteEditing && !status.recoveryRequired;
}
static void openUpdates() {
  uc::configService.exitSetup();
  outputs::pause(true);
  ota_update::open();
}
static void pauseOutput(bool pausedByConfig) {
  configPaused = pausedByConfig;
  outputs::pause(pausedByConfig || pairing.active() || ota_update::enabled() || ui.cuesPaused());
}
static void requestReconfiguration() {
  settingsChanged = true;
}
static void statusChanged(const uc::ConfigStatus &status) {
  outputs::securityPasskey(status.passkey);
  outputs::setupWindow(status.setup);
}
static bool updateBluetoothName() {
  char name[ble_name::Capacity];
  const char *deviceName = activeProfile()["name"] | "";
  ble_name::format(name, sizeof(name), isTransmitter, deviceName, bluetoothSuffix);
  if (!outputs::configureName(name)) {
    return false;
  }
  strlcpy(snapshot.bluetoothName, name, sizeof(snapshot.bluetoothName));
  return true;
}
static void configureCloudOutput() {
  bool cloudEnabled = false, lanEnabled = false;
  for (const char *event : {"previous", "next"}) {
    for (auto action : activeProfile()[event].as<JsonArrayConst>()) {
      cloudEnabled |= isTransmitter && action["enabled"] == true && action["type"] == "cloud";
      lanEnabled |= isTransmitter && action["enabled"] == true && action["type"] == "lan";
    }
  }
  lan_output::configure(lanEnabled, deviceId, activeProfile()["name"] | "M5 clicker");
  cloud_output::configure(uc::configService.cloudRoom(), uc::configService.cloudToken(),
                          cloudEnabled, String(activeProfile()["name"] | "M5 clicker"));
}

static void configureWifi(JsonArrayConst savedNetworks) {
  std::vector<outputs::WifiNetwork> networks;
  for (auto saved : savedNetworks) {
    outputs::WifiNetwork network{};
    strlcpy(network.ssid, saved["ssid"] | "", sizeof(network.ssid));
    strlcpy(network.password, uc::configService.wifiPassword(network.ssid).c_str(),
            sizeof(network.password));
    networks.push_back(network);
  }
  outputs::configureWifi(networks);
}

static uint8_t radioPreset() {
  return uc::configService.settings()["radio"] == "long_range" ? 12 : 7;
}
static bool hasRadioKey() {
  return radioKey.valid() || (!isTransmitter && uc::configService.radioKeys().count);
}
static void requestBeacon() {
  lastBroadcastAt = millis() - configuredChannel.beaconIntervalMs(deviceId) - 1;
}
static void configureRadio(uint8_t spreadingFactor) {
  const radio_channel::Channel channel{uc::configService.settings()["radioBand"] == 868, spreadingFactor};
  if (!radioReady || channel != configuredChannel) {
    // Returning to a preset requires a fresh baseline from its transmitters.
    for (auto &heard : listener.seen) {
      heard.used = false;
    }
    if (transmitting) {
      radio.finishTransmit();
      transmitting = false;
    }
    radioReady = radio.begin(channel.frequencyMHz(), 125.0, channel.spreadingFactor, 5,
                             RADIOLIB_SX126X_SYNC_WORD_PRIVATE, 10, 8,
                             pins::RadioTcxoVoltage) == RADIOLIB_ERR_NONE;
    if (radioReady) {
      radioReady = radio.setDio2AsRfSwitch(true) == RADIOLIB_ERR_NONE &&
                   radio.setCRC(2) == RADIOLIB_ERR_NONE &&
                   radio.setCurrentLimit(140) == RADIOLIB_ERR_NONE &&
                   radio.setRxBoostedGainMode(true) == RADIOLIB_ERR_NONE;
    }
    if (radioReady) {
      const bool changedBand = channel.eu868 != configuredChannel.eu868;
      configuredChannel = channel;
      radioInterruptPending = false;
      if (changedBand) requestBeacon();
      radio.setDio1Action(radioInterrupt);
      radio.startReceive();
    }
  }
}

static void startEpoch() {
  bootId = isTransmitter && radioKey.valid() ? radio_broadcast::reserveBoot() : 0;
  bootReserved = bootId != 0;
  if (!bootReserved) {
    // Direct and Cloud outputs still need a click identity when LoRa is unavailable.
    bootId = esp_random();
    if (!bootId) {
      bootId = 1;
    }
  }
  sequence = 0;
}

static void configureRadioKey(bool roleChanged) {
  const auto &keys = uc::configService.radioKeys();
  if (radioKeyLoaded && !roleChanged && (isTransmitter || listener.saved == keys.count) &&
      !memcmp(keys.shared.bytes, radioKey.bytes, sizeof(radioKey.bytes))) {
    return;
  }
  radioKeyLoaded = true;
  radioKey = keys.shared;
  listener = {};
  displayedTx = 0;
  startEpoch();
  if (!isTransmitter) {
    listener.configure(keys);
  }
}

static bool applySettings() {
  outputs::pause(true);
  const auto &settings = uc::configService.settings();
  bool previousRole = isTransmitter;
  isTransmitter = settings["role"] != "rx";
  configureRadioKey(previousRole != isTransmitter);
  profileIndex = settings["activeProfile"] | 0;
  bool bluetoothNameReady = updateBluetoothName();
  outputs::configureEndpoints(activeProfile());
  configureCloudOutput();
  configureWifi(settings["wifi"].as<JsonArrayConst>());
  configureRadio(pairing.active() ? 7 : radioPreset());
  settingsChanged = false;
  outputs::pause(paused());
  return bluetoothNameReady;
}
// Reserve the identity before dispatch, even if the radio is busy or disabled.
static radio_broadcast::Packet makePacket(uint8_t direction) {
  radio_broadcast::Packet packet;
  packet.id = deviceId;
  if (sequence == UINT32_MAX) {
    startEpoch();
  }
  packet.boot = bootId;
  packet.sequence = ++sequence;
  packet.direction = direction;
  strlcpy(packet.name, activeProfile()["name"] | "Clicker", sizeof(packet.name));
  return packet;
}
static bool transmitFrame(const uint8_t *bytes, size_t size) {
  transmitAirtimeMs = (radio.getTimeOnAir(size) + 999) / 1000;
  if (configuredChannel.eu868 && !euAirtime.reserve(esp_timer_get_time() / 1000, transmitAirtimeMs + 5)) {
    return false;
  }
  radio.standby();
  radioInterruptPending = false;
  transmitting = radio.startTransmit(bytes, size) == RADIOLIB_ERR_NONE;
  transmitStartedAt = millis();
  lastBroadcastAt = transmitStartedAt;
  if (!transmitting) {
    radio.startReceive();
  }
  return transmitting;
}
static bool broadcast(const radio_broadcast::Packet &packet) {
  if (pairing.active() || !isTransmitter || !radioReady || !bootReserved || transmitting) {
    return false;
  }
  uint8_t bytes[radio_broadcast::Size];
  if (!radio_broadcast::encode(packet, radioKey, bytes)) {
    return false;
  }
  return transmitFrame(bytes, sizeof(bytes));
}
static void submitButtonCue(bool next) {
  if (!isTransmitter || paused()) {
    return;
  }
  const auto packet = makePacket(next ? radio_broadcast::Next : radio_broadcast::Previous);
  snapshot.outcome = displayOutcome(
      outputs::submit(activeProfile(), packet, broadcast, [] { return !transmitting; }));
}
static bool commitPairing(bool tx, uint64_t peer, radio_pairing::Group &group) {
  if (tx != isTransmitter || uc::configService.outputPaused()) {
    return false;
  }
  if (tx) {
    group.key = radioKey;
    if (!group.key.valid()) {
      esp_fill_random(group.key.bytes, sizeof(group.key.bytes));
    }
    group.longRange = uc::configService.settings()["radio"] == "long_range";
    // No earlier broadcast from this TX can be accepted by the joining RX.
    uint32_t epoch = radio_broadcast::reserveBoot();
    if (!epoch) {
      return false;
    }
    group.floor = uint64_t(epoch) << 32;
  } else if (!radio_broadcast::ReplayGuard{group.key}(peer, group.floor)) {
    return false;
  }
  char hex[65];
  group.key.toHex(hex);
  if (!uc::configService.saveRadioGroup(hex, group.longRange, tx ? 0 : peer)) {
    return false;
  }
  if (tx) {
    radioKey = group.key;
    bootId = uint32_t(group.floor >> 32);
    sequence = 0;
    bootReserved = true;
  } else {
    listener.configure(uc::configService.radioKeys(), peer);
    displayedTx = peer;
  }
  return true;
}

static void closeRadioPairing() {
  pairing.close();
  configureRadio(radioPreset());
  if (isTransmitter) {
    requestBeacon();
  }
}

static void pollRadio() {
  if (!radioReady) {
    return;
  }
  if (transmitting) {
    // Allow for ramp-up and scheduling jitter if the TX-done interrupt is lost.
    constexpr uint32_t guardMs = 30;
    if (radioInterruptPending || uint32_t(millis() - transmitStartedAt) > transmitAirtimeMs + guardMs) {
      radio.finishTransmit();
      transmitting = false;
      radioInterruptPending = false;
      radio.startReceive();
    }
    return;
  }
  if (radioInterruptPending) {
    radioInterruptPending = false;
    uint8_t bytes[radio_pairing::MaxSize];
    static_assert(sizeof(bytes) >= radio_broadcast::Size);
    size_t packetLength = radio.getPacketLength();
    int state =
        packetLength && packetLength <= sizeof(bytes) ? radio.readData(bytes, packetLength)
                                                    : RADIOLIB_ERR_UNKNOWN;
    int16_t rssi = radio.getRSSI();
    radio.startReceive();
    if (pairing.active() && state == RADIOLIB_ERR_NONE) {
      pairing.receive(bytes, packetLength, millis());
      const auto &keys = uc::configService.radioKeys();
      if (!isTransmitter && pairing.state() == radio_pairing::State::Compare &&
          keys.full() && !keys.find(pairing.transmitterId())) {
        pairingFull = true;
        pairing.fail();
      }
    } else if (!isTransmitter && state == RADIOLIB_ERR_NONE) {
      radio_broadcast::Packet packet;
      const auto *key = uc::configService.radioKeys().authenticate(bytes, packetLength, packet);
      if (key) {
        bool cue = listener.receive(packet, rssi, millis(), radio_broadcast::ReplayGuard{*key});
        if (cue && !paused()) {
          snapshot.outcome = displayOutcome(outputs::submit(activeProfile(), packet));
        }
      }
    }
  }
  if (pairing.active()) {
    radio_pairing::Frame frame;
    if (pairing.poll(millis(), frame)) {
      transmitFrame(frame.bytes, frame.size);
    }
    return;
  }
  if (isTransmitter && bootReserved && !paused() && !outputs::eventActive() &&
      uint32_t(millis() - lastBroadcastAt) > configuredChannel.beaconIntervalMs(deviceId)) {
    // A budget-limited beacon must not retry in a tight loop.
    lastBroadcastAt = millis();
    broadcast(makePacket(radio_broadcast::Beacon));
  }
}
static void updateOutputSummary() {
  hasDirectOutput = false;
  usbCues = false;
  snapshot.cloudEnabled = false;
  const char *mode = "";
  bool multiple = false;
  bool bluetoothKeyboard = false, bluetoothMidi = false;
  for (const char *event : {"previous", "next"}) {
    for (auto action : activeProfile()[event].as<JsonArrayConst>()) {
      if (action["enabled"] == true && action["type"] != "lora") {
        hasDirectOutput = true;
        const char *type = action["type"] | "";
        usbCues |= !strcmp(type, "usb_companion");
        snapshot.cloudEnabled |= isTransmitter && !strcmp(type, "cloud");
#if !defined(CLIKKA_TBEAM_SUPREME)
        bluetoothKeyboard |= !strcmp(type, "ble_keyboard");
#endif
        bluetoothMidi |= !strcmp(type, "ble_midi");
        if (mode[0] && strcmp(mode, type)) {
          multiple = true;
        } else {
          mode = type;
        }
      }
    }
  }
  snapshot.route = hasDirectOutput ? device_ui::Route::Direct : device_ui::Route::LoRa;
  strlcpy(snapshot.output, multiple ? "actions" : mode, sizeof(snapshot.output));
  snapshot.bluetooth = outputs::bluetoothStatus(bluetoothKeyboard, bluetoothMidi);
}

static uint64_t displayTransmitter(uint32_t now, int step = 0) {
#if defined(CLIKKA_TBEAM_SUPREME)
  // Keep the newly paired TX selected for its preset warning until pairing closes.
  const bool preferRecent = snapshot.radioPairing == radio_pairing::State::Off;
#else
  const bool preferRecent = false;
#endif
  return listener.displayId(displayedTx, now, step, preferRecent);
}

static void updateReceiverRoster() {
  snapshot.receiverRosterKnown = true;
  snapshot.needsRadioKey = !hasRadioKey();
  snapshot.linkMonitoringAvailable = radioReady && !snapshot.needsRadioKey;
  const uint32_t now = millis();
  displayedTx = displayTransmitter(now);
  snprintf(snapshot.cueReceiverId, sizeof(snapshot.cueReceiverId), "%012llx",
           (unsigned long long)displayedTx);
  const auto &keys = uc::configService.radioKeys();
  snapshot.longRange = radioPreset() == 12;
  snapshot.eu868 = uc::configService.settings()["radioBand"] == 868;
  snapshot.presetMismatch = false;
  for (unsigned i = 0; i < 8; ++i) {
    auto &row = snapshot.receivers[i];
    row = device_ui::ReceiverLink{};
    const auto &heard = listener.seen[i];
    if (!isTransmitter && listener.visible(i, now)) {
      row.paired = true;
      row.saved = i < listener.saved;
      row.checkPreset = !heard.used && row.saved &&
                        keys.entries[i].longRange != snapshot.longRange;
      if (row.checkPreset && heard.packet.id == displayedTx) {
        snapshot.presetMismatch = true;
      }
      row.fresh = listener.recent(heard, now);
      row.signalValid = row.fresh;
      row.state = row.fresh ? device_ui::ReceiverState::Connected : device_ui::ReceiverState::Offline;
      row.rssiDbm = heard.rssi;
      row.lastSeenSeconds = uint32_t(now - heard.at) / 1000;
      snprintf(row.deviceId, sizeof(row.deviceId), "%012llx", (unsigned long long)heard.packet.id);
      if (heard.packet.name[0]) {
        strlcpy(row.name, heard.packet.name, sizeof(row.name));
      } else {
        snprintf(row.name, sizeof(row.name), "TX %06lX", (unsigned long)(heard.packet.id & 0xffffff));
      }
    }
  }
}

static void updateBatteryReading() {
  static uint32_t batteryAt = 0;
  if (!batteryAt || uint32_t(millis() - batteryAt) > 60000) {
    batteryAt = millis();
#if defined(CLIKKA_TBEAM_SUPREME)
    int batteryMillivolts = tbeam_supreme::batteryMillivolts();
#else
    int batteryMillivolts = analogReadMilliVolts(pins::BatterySense) * 2;
#endif
    snapshot.battery = batteryMillivolts < 2500   ? device_ui::Battery::Unknown
                       : batteryMillivolts < 3500 ? device_ui::Battery::Low
                       : batteryMillivolts < 3900 ? device_ui::Battery::Medium
                                                  : device_ui::Battery::High;
    snapshot.batteryPercent =
        batteryMillivolts < 2500 ? -1 : constrain((batteryMillivolts - 3300) * 100 / 900, 0, 100);
    cloud_output::setBatteryPercent(snapshot.batteryPercent);
  }
}

static void updateSnapshot() {
  updateBluetoothName();
  const auto status = uc::configService.status();
  snapshot.radioPairing = pairing.displayState(millis());
  snapshot.pairingFull = pairingFull;
  snapshot.comparisonCode = pairing.code();
  snapshot.role = isTransmitter ? device_ui::Role::Tx : device_ui::Role::Rx;
  updateOutputSummary();
  snapshot.setup = status.editing ? device_ui::Setup::Editing
                   : status.setup ? device_ui::Setup::Pairing
                                  : device_ui::Setup::None;
  snapshot.paused = configPaused;
  snapshot.recoveryRequired = status.recoveryRequired;
  snapshot.update = ota_update::status();
  updateReceiverRoster();
  const char *activeName = activeProfile()["name"] | "";
  if (activeName[0]) {
    strlcpy(snapshot.deviceName, activeName, sizeof(snapshot.deviceName));
  } else {
    snprintf(snapshot.deviceName, sizeof(snapshot.deviceName), "%04X", unsigned(bluetoothSuffix));
  }
  snapshot.wifiConnected = WiFi.status() == WL_CONNECTED;
  snapshot.cloudLinked = cloud_output::linked() ||
                         (cloud_output::connected() && !uc::configService.cloudRoom().isEmpty());
  cloud_output::pairingCode(snapshot.cloudCode, sizeof(snapshot.cloudCode));
#if defined(CLIKKA_TBEAM_SUPREME)
  strlcpy(snapshot.setupLine1, "USB serial setup", sizeof(snapshot.setupLine1));
#else
  strlcpy(snapshot.setupLine1, status.editing ? "USB serial setup" : "Keyboard / MIDI pairing",
          sizeof(snapshot.setupLine1));
#endif
  if (status.editing) {
    strlcpy(snapshot.setupLine2, "Apply or Cancel in app", sizeof(snapshot.setupLine2));
  } else {
    snprintf(snapshot.setupLine2, sizeof(snapshot.setupLine2), "%06lu",
             (unsigned long)status.passkey);
  }
  updateBatteryReading();
#if defined(CLIKKA_TBEAM_SUPREME)
  tbeam_supreme::display(snapshot, outputs::usbKeyboardConnected());
#else
  const bool backlight = uc::configService.settings()["backlight"] | false;
  if (snapshot.backlight != backlight) {
    const uint8_t mask = pins::DisplayPowerMask | (backlight ? pins::BacklightMask : 0);
    snapshot.backlightError = !writeExpanderRegister(1, mask);
    if (!snapshot.backlightError) {
      snapshot.backlight = backlight;
    }
  }
  ui.setSnapshot(snapshot);
  device_ui::Frame frame;
  ui.render(frame);
  device_ui::submitDisplay(frame);
#endif
}
static void pollSerial() {
  // The reader flushes on open and uses a fresh uptime baseline to reject buffered clicks.
  static uint32_t lastReady = 0;
  if (usbCues && !paused() && uint32_t(millis() - lastReady) >= 1000 && Serial) {
    lastReady = millis();
    Serial.printf("CUE:{\"v\":1,\"type\":\"ready\",\"receiverId\":\"%012llx\",\"ms\":%lu}\n",
                  (unsigned long long)deviceId, (unsigned long)lastReady);
  }
  static String line;
  static bool overflow = false;
  unsigned budget = 256;
  while (budget-- && Serial.available()) {
    char byte = Serial.read();
    if (byte == '\n') {
      if (!overflow && line.startsWith("UC:")) {
        String reply = uc::configService.processSerialRequest(line.substring(3));
        Serial.print("UC:");
        Serial.println(reply);
      }
      line = "";
      overflow = false;
    } else if (byte != '\r') {
      if (line.length() < uc::kConfigMaxMessage + 3) {
        line += byte;
      } else {
        overflow = true;
      }
    }
  }
}
static bool initializeBoard() {
#if defined(CLIKKA_TBEAM_SUPREME)
  return tbeam_supreme::begin();
#else
  pinMode(pins::Buzzer, OUTPUT);
  digitalWrite(pins::Buzzer, LOW);
  pinMode(pins::PreviousButton, INPUT_PULLUP);
  pinMode(pins::NextButton, INPUT_PULLUP);
  Wire1.begin(pins::ExpanderSda, pins::ExpanderScl);
  bool board = writeExpanderRegister(1, pins::DisplayPowerMask) && writeExpanderRegister(3, 0xc1);
  pinMode(pins::RadioPower, OUTPUT);
  digitalWrite(pins::RadioPower, HIGH);
  // GPS remains powered down; no GPS UART, tracker, or upload code is linked.
  pinMode(pins::GpsReset, OUTPUT);
  digitalWrite(pins::GpsReset, HIGH);
  pinMode(pins::GpsPower, OUTPUT);
  digitalWrite(pins::GpsPower, LOW);
  delay(100);
  return board;
#endif
}

static void haltStartup(const char *reason) {
  ota_update::confirmBoot(false);
  Serial.println(reason);
  for (;;) {
    delay(1000);
  }
}

static void completePendingReset() {
  // Finish a reset before advertising or restoring any configured Wi-Fi
  // connection.
  auto resetState = reset_journal::state();
  if (resetState == reset_journal::State::Unavailable) {
    haltStartup("Reset journal unavailable; outputs locked");
  }
  if (resetState == reset_journal::State::Pending) {
    Serial.println("Completing requested factory reset");
    bool cleared = uc::configService.factoryReset() && outputs::bondsCleared() &&
                   outputs::forgetWifi() && cloud_output::forgetAccount();
    if (!cleared || !reset_journal::mark(false)) {
      haltStartup("Reset incomplete; restart to retry, outputs locked");
    }
    Serial.println("Factory reset complete");
  }
}

void setup() {
  Serial.begin(115200);
  Serial.printf("Clikka %s starting\n", CLIKKA_VERSION);
  bool board = initializeBoard();
#if defined(CLIKKA_TBEAM_SUPREME)
  displayReady = board && tbeam_supreme::beginDisplay();
#else
  displayReady = device_ui::beginDisplay();
#endif
  Serial.printf("Display task %s\n", displayReady ? "ready" : "allocation failed");
  SPI.begin(pins::RadioClock, pins::RadioMiso, pins::RadioMosi, pins::RadioSelect);
  deviceId = ESP.getEfuseMac() & 0xffffffffffffULL;
  char id[13];
  snprintf(id, sizeof(id), "%012llx", (unsigned long long)deviceId);
  uint8_t bluetoothMac[6];
  ESP_ERROR_CHECK(esp_read_mac(bluetoothMac, ESP_MAC_BT));
  bluetoothSuffix = (uint16_t(bluetoothMac[4]) << 8) | bluetoothMac[5];
  char defaultDeviceName[5];
  snprintf(defaultDeviceName, sizeof(defaultDeviceName), "%04X", unsigned(bluetoothSuffix));
  BLEServer *server = outputs::begin();
  uc::ConfigHooks hooks;
  hooks.radioPairingActive = []() { return pairing.active(); };
  hooks.pauseOutput = pauseOutput;
  hooks.changed = requestReconfiguration;
  hooks.clearBonds = outputs::clearBonds;
  hooks.clearCloudAccount = cloud_output::forgetAccount;
  hooks.cloudStatus = [](JsonObject status) {
    status["wifiConnected"] = WiFi.status() == WL_CONNECTED;
    status["connected"] = cloud_output::connected();
    char code[9];
    cloud_output::pairingCode(code, sizeof(code));
    status["pairingCode"] = code;
  };
  hooks.statusChanged = statusChanged;
  hooks.updatesActive = ota_update::enabled;
  hooks.openUpdates = []() {
    if (!canOpenUpdates()) {
      return false;
    }
    updateScreenRequested = true;
    return true;
  };
  if (!board || !server ||
      !uc::configService.begin(id, CLIKKA_VERSION, hooks, defaultDeviceName)) {
    haltStartup("Hardware/config initialization failed; outputs disabled");
  }
  completePendingReset();
  outputs::securityPasskey(uc::configService.status().passkey);
  if (!applySettings()) {
    haltStartup("Bluetooth name initialization failed; outputs disabled");
  }
  configPaused = uc::configService.outputPaused();
  outputs::pause(configPaused);
  BLEDevice::startAdvertising();
  ota_update::confirmBoot(radioReady || hasDirectOutput);
  updateSnapshot();
  Serial.printf("Startup complete: %s, radio %s, display %s\n", isTransmitter ? "TX" : "RX",
                radioReady ? "ready" : "unavailable",
                displayReady ? "frame queued" : "unavailable");
}
static void pollButtons() {
#if defined(CLIKKA_TBEAM_SUPREME)
  auto event = tbeam_supreme::pollButton(uc::configService.status().setup, snapshot.radioPairing, ota_update::status().state);
#else
  auto event = ui.poll(digitalRead(pins::PreviousButton) == LOW,
                       digitalRead(pins::NextButton) == LOW, millis());
#endif
  switch (event) {
  case device_ui::Action::Previous:
    submitButtonCue(false);
    break;
  case device_ui::Action::Next:
    submitButtonCue(true);
    break;
  case device_ui::Action::OpenRadioPairing:
    if (!uc::configService.outputPaused() && !ota_update::enabled() && displayReady) {
      outputs::pause(true);
      pairingFull = false;
      configureRadio(7);
      if (radioReady) {
        pairing.start(isTransmitter, deviceId, millis(), commitPairing);
      } else {
        pairing.fail();
      }
    }
    updateSnapshot();
    break;
  case device_ui::Action::ConfirmRadioPairing:
    pairing.confirm(millis());
    updateSnapshot();
    break;
  case device_ui::Action::CloseRadioPairing:
    closeRadioPairing();
    updateSnapshot();
    break;
  case device_ui::Action::OpenSetup:
  case device_ui::Action::OpenPairing:
    uc::configService.enterSetup();
    break;
  case device_ui::Action::CloseSetup:
    uc::configService.exitSetup();
    break;
  case device_ui::Action::ToggleBacklight:
    snapshot.backlightError = !uc::configService.setBacklight(!snapshot.backlight);
    updateSnapshot();
    break;
  case device_ui::Action::SelectPrevious:
  case device_ui::Action::SelectNext:
    displayedTx = displayTransmitter(millis(), event == device_ui::Action::SelectNext ? 1 : -1);
    updateSnapshot();
    break;
  case device_ui::Action::CycleProfile:
    profileIndex = (profileIndex + 1) % uc::configService.settings()["profiles"].size();
    outputs::configureEndpoints(activeProfile());
    configureCloudOutput();
    break;
  case device_ui::Action::RetryCloud:
    if (isTransmitter && snapshot.cloudEnabled) {
      configureCloudOutput();
    }
    break;
  case device_ui::Action::OpenUpdates:
    if (canOpenUpdates()) {
      openUpdates();
    }
    break;
  case device_ui::Action::CloseUpdates:
    ota_update::close();
    break;
  case device_ui::Action::CheckUpdate:
    ota_update::check();
    break;
  case device_ui::Action::InstallUpdate:
    if (snapshot.battery == device_ui::Battery::Low) {
      break;
    }
    ota_update::install();
    break;
  case device_ui::Action::FactoryReset:
    outputs::pause(true);
    {
      // Clear the display selection left by older single-transmitter firmware.
      Preferences selection;
      if (selection.begin("uc-listener", false)) {
        selection.clear();
        selection.end();
      }
    }
    if (reset_journal::mark(true)) {
      ESP.restart();
    } else {
      snapshot.outcome = device_ui::Outcome::Rejected;
    }
    break;
  default:
    break;
  }
}

void loop() {
  ota_update::poll();

  uc::configService.poll();
  if (updateScreenRequested) {
    updateScreenRequested = false;
    if (canOpenUpdates()) {
      openUpdates();
    }
  }
  if (settingsChanged) {
    applySettings();
  }
  pollButtons();
  outputs::pause(paused());
  outputs::poll();
  outputs::Result result;
  if (outputs::takeResult(result)) {
    snapshot.outcome = displayOutcome(result);
  }
  pollRadio();
  pollSerial();
  static uint32_t uiAt = 0;
  if (uint32_t(millis() - uiAt) >= 100) {
    uiAt = millis();
    updateSnapshot();
  }
  delay(1);
}
