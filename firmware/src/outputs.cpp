#include "outputs.h"
#include "board_pins.h"
#include "ble_name.h"
#include "output_codec.h"
#include "serial_cue.h"
#include "output_safety.h"
#include "socket_output.h"
#include "cloud_output.h"
#include <BLEDevice.h>
#include <BLEHIDDevice.h>
#include <BLESecurity.h>
#include <WiFi.h>
#include <memory>
#include "wifi_retry.h"
#include <atomic>
#include <host/ble_gatt.h>
#include <host/ble_hs_mbuf.h>
#include <host/ble_store.h>
#include <services/gap/ble_svc_gap.h>
#include <esp_random.h>
#if defined(CLIKKA_TBEAM_SUPREME)
#include "tbeam_supreme.h"
#include <USB.h>
#include <USBHIDKeyboard.h>
#endif
namespace outputs {
#if defined(CLIKKA_TBEAM_SUPREME)
static USBHID usbHid(HID_ITF_PROTOCOL_KEYBOARD);
static USBHIDKeyboard usbKeyboard;
bool usbKeyboardConnected() {
  return USB;
}
#endif
static BLEServer *server;
static char currentName[ble_name::Capacity] = {};
static BLECharacteristic *keyboard, *keyboardProtocol, *midi;
static constexpr size_t KeyboardReportSize = 8;
static std::atomic<bool> connected{false}, encrypted{false}, subscribedKey{false},
    subscribedMidi{false};
static std::atomic<bool> restartAdvertising{false}, resetRelease{true}, paused{true};
static std::atomic<bool> physicalSetup{false}, bondFault{false};
static std::atomic<bool> newBleConnection{false}, bleConnectionFailed{false};
static std::atomic<uint32_t> generation{0}, passkey{0};
// A connection change must only invalidate work on that transport.
static std::atomic<uint32_t> wifiGeneration{0}, bleGeneration{0};
static uint32_t eventWifiGeneration, eventBleGeneration;
static constexpr uint16_t NoConnection = BLE_HS_CONN_HANDLE_NONE;
static std::atomic<uint16_t> connection{NoConnection};
// Only the NimBLE host task reads or writes subscriptions reported before onConnect.
static uint16_t earlyKeySubscriber = NoConnection, earlyMidiSubscriber = NoConnection;
static QueueHandle_t jobs, results, wifiChanges, dnsChanges;
static TaskHandle_t networkWorker;
static portMUX_TYPE dnsLock = portMUX_INITIALIZER_UNLOCKED;
struct Endpoint {
  char host[64];
  uint32_t address;
  bool ready;
};
struct Endpoints {
  Endpoint items[16]{};
  size_t size = 0;
};
static Endpoints cachedEndpoints;
static bool resolve(const char *host, IPAddress &ip) {
  if (ip.fromString(host)) {
    return true;
  }
  bool ready = false;
  uint32_t address = 0;
  portENTER_CRITICAL(&dnsLock);
  for (size_t i = 0; i < cachedEndpoints.size; ++i) {
    if (!strcmp(host, cachedEndpoints.items[i].host)) {
      ready = cachedEndpoints.items[i].ready;
      address = cachedEndpoints.items[i].address;
      break;
    }
  }
  portEXIT_CRITICAL(&dnsLock);
  if (ready) {
    ip = IPAddress(address);
  }
  return ready;
}
static void dnsTask(void *) {
  Endpoints endpoints;
  uint32_t last = 0;
  for (;;) {
    bool changed = xQueueReceive(dnsChanges, &endpoints, pdMS_TO_TICKS(500)) == pdPASS;
    if (WiFi.status() != WL_CONNECTED) {
      last = 0;
      continue;
    }
    if (!changed && last && uint32_t(millis() - last) < 10000) {
      continue;
    }
    for (size_t i = 0; i < endpoints.size; ++i) {
      uint32_t epoch = wifiGeneration;
      IPAddress ip;
      bool ready =
          WiFi.hostByName(endpoints.items[i].host, ip) == 1 && WiFi.status() == WL_CONNECTED;
      portENTER_CRITICAL(&dnsLock);
      if (epoch == wifiGeneration && i < cachedEndpoints.size &&
          !strcmp(endpoints.items[i].host, cachedEndpoints.items[i].host)) {
        cachedEndpoints.items[i].address = uint32_t(ip);
        cachedEndpoints.items[i].ready = ready;
      }
      portEXIT_CRITICAL(&dnsLock);
    }
    last = millis();
  }
}
static ActionSequence sequence;
static bool (*broadcastAction)(const radio_broadcast::Packet &) = nullptr;
static radio_broadcast::Packet eventPacket;
static bool (*canBroadcast)() = nullptr;
static Result submitAction(JsonObjectConst action, Ticket ticket);
using Wifi = std::vector<WifiNetwork>;
struct Job {
  uint8_t bytes[160];
  size_t size;
  uint32_t address;
  uint16_t port;
  bool tcp, http;
  uint32_t at, generation;
  Ticket ticket;
};
struct LocalJob {
  Ticket ticket;
  uint32_t at, generation, connectionGeneration;
  uint8_t bytes[3], size, noteChannel;
};
static QueueHandle_t keyJobs, midiJobs;
static std::atomic<bool> pauseRelease{false}, releasing{true};
// Only the local output task touches the report/release state.
static output_safety::Release release;
static output_safety::BluetoothDeadline bluetoothDeadline;
static uint32_t keyAt = 0, midiAt = 0;
static uint8_t releaseChannel = 1;

class ServerCallbacks final : public BLEServerCallbacks {
  void onConnect(BLEServer *, ble_gap_conn_desc *desc) override {
    const uint16_t handle = desc->conn_handle;
    if (connection != NoConnection) {
      server->disconnect(handle);
      return;
    }
    ++bleGeneration;
    connection = handle;
    encrypted = desc->sec_state.encrypted && desc->sec_state.authenticated;
    const bool keySubscribed = earlyKeySubscriber == handle;
    const bool midiSubscribed = earlyMidiSubscriber == handle;
    subscribedKey = keySubscribed;
    subscribedMidi = midiSubscribed;
    earlyKeySubscriber = earlyMidiSubscriber = NoConnection;
    newBleConnection = true;
    resetRelease = true;
    connected = true;
    Serial.printf("BLE connected: handle=%u encrypted=%u authenticated=%u keyboard=%u midi=%u\n",
                  handle, desc->sec_state.encrypted, desc->sec_state.authenticated,
                  unsigned(keySubscribed), unsigned(midiSubscribed));
    if (!desc->sec_state.encrypted) {
      BLESecurity::startSecurity(handle);
    }
  }
  void onDisconnect(BLEServer *, ble_gap_conn_desc *desc) override {
    if (connection != desc->conn_handle) {
      return;
    }
    Serial.printf("BLE disconnected: handle=%u\n", desc->conn_handle);
    connected = false;
    ++bleGeneration;
    connection = NoConnection;
    encrypted = false;
    subscribedKey = false;
    subscribedMidi = false;
    resetRelease = true;
    restartAdvertising = true;
  }
};
class Security final : public BLESecurityCallbacks {
  bool onSecurityRequest() override { return physicalSetup; }
  void onPassKeyNotify(uint32_t) override {
    if (!physicalSetup && connection != NoConnection) {
      bleConnectionFailed = true;
      server->disconnect(connection);
    }
  }
  uint32_t onPassKeyRequest() override { return passkey; }
  bool onConfirmPIN(uint32_t) override { return false; }
  void onAuthenticationComplete(ble_gap_conn_desc *desc) override {
    if (connection != desc->conn_handle) {
      return;
    }
    const bool authenticated = desc->sec_state.encrypted && desc->sec_state.authenticated;
    encrypted = authenticated;
    if (!authenticated) {
      bleConnectionFailed = true;
    }
    Serial.printf("BLE security: handle=%u encrypted=%u authenticated=%u\n", desc->conn_handle,
                  desc->sec_state.encrypted, desc->sec_state.authenticated);
  }
};
class Reports final : public BLECharacteristicCallbacks {
  void onSubscribe(BLECharacteristic *c, ble_gap_conn_desc *desc, uint16_t v) override {
    const uint16_t handle = desc->conn_handle;
    const bool key = c == keyboard;
    const bool enabled = (v & 1) != 0;
    if (connection == NoConnection) {
      auto &subscriber = key ? earlyKeySubscriber : earlyMidiSubscriber;
      if (enabled) {
        subscriber = handle;
        Serial.printf("BLE %s notifications enabled before connect: handle=%u\n",
                      key ? "keyboard" : "MIDI", handle);
      } else if (subscriber == handle) {
        subscriber = NoConnection;
      }
      return;
    }
    if (connection != handle) {
      return;
    }
    (key ? subscribedKey : subscribedMidi) = enabled;
    Serial.printf("BLE %s notifications %s\n", key ? "keyboard" : "MIDI",
                  enabled ? "enabled" : "disabled");
    resetRelease = true;
  }
};
output_safety::BluetoothStatus bluetoothStatus(bool keyboardEnabled, bool midiEnabled) {
  using output_safety::BluetoothStatus;
  if (!keyboardEnabled && !midiEnabled) {
    return BluetoothStatus::Disabled;
  }
  if (connected && encrypted && ((keyboardEnabled && subscribedKey) || (midiEnabled && subscribedMidi))) {
    return BluetoothStatus::Ready;
  }
  if (bleConnectionFailed) {
    return BluetoothStatus::Failed;
  }
  return connected ? BluetoothStatus::Connecting : BluetoothStatus::Waiting;
}

static bool notify(BLECharacteristic *c, const uint8_t *bytes, size_t n, bool subscribed) {
  const uint16_t handle = connection;
  if (!connected || !encrypted || !subscribed || handle == NoConnection) {
    return false;
  }
  ble_gap_conn_desc desc{};
  if (ble_gap_conn_find(handle, &desc) != 0 || !desc.sec_state.encrypted ||
      !desc.sec_state.authenticated) {
    return false;
  }
  auto *packet = ble_hs_mbuf_from_flat(bytes, n);
  if (!packet) {
    return false;
  }
  c->setValue(bytes, n);
  const int result = ble_gatts_notify_custom(handle, c->getHandle(), packet);
  if (result != 0) {
    Serial.printf("BLE notification failed: attribute=%u status=%d\n", c->getHandle(), result);
  }
  return result == 0;
}
static bool keyboardReady() {
#if defined(CLIKKA_TBEAM_SUPREME)
  return usbKeyboardConnected();
#else
  return connected && encrypted && subscribedKey;
#endif
}
static bool keyReport(uint8_t key = 0, uint8_t modifiers = 0) {
  uint8_t bytes[KeyboardReportSize] = {modifiers, 0, key};
#if defined(CLIKKA_TBEAM_SUPREME)
  return usbHid.SendReport(HID_REPORT_ID_KEYBOARD, bytes, sizeof(bytes), 20);
#else
  return notify(keyboard, bytes, sizeof(bytes), subscribedKey);
#endif
}
static bool midiReport(const uint8_t *bytes, size_t n) {
  uint16_t stamp = millis() & 8191;
  uint8_t packet[5] = {uint8_t(0x80 | (stamp >> 7)), uint8_t(0x80 | (stamp & 127)), 0, 0, 0};
  memcpy(packet + 2, bytes, n);
  return notify(midi, packet, n + 2, subscribedMidi);
}
static bool allNotesOff() {
  uint8_t message[3];
  // One channel per poll: restarting a 16-notification burst can starve later channels.
  output_codec::midi(output_codec::ControlChange, releaseChannel, 123, 0, false, message);
  if (!midiReport(message, 3)) {
    return false;
  }
  if (++releaseChannel <= 16) {
    return false;
  }
  releaseChannel = 1;
  release.note = false;
  return true;
}
static void pollReleases() {
  if (resetRelease.exchange(false)) {
    release.reconnect();
    releaseChannel = 1;
  }
  if (pauseRelease.exchange(false)) {
    release.pause();
    releaseChannel = 1;
  }
  if (uint32_t(millis() - keyAt) >= 30) {
    keyAt = millis();
    if (release.keyboard && keyboardReady()) {
      release.keyboard = !keyReport();
    }
  }
  if (uint32_t(millis() - midiAt) >= 30) {
    midiAt = millis();
    if (release.midi && connected && encrypted && subscribedMidi) {
      release.midi = !allNotesOff();
    }
    if (release.note) {
      uint8_t bytes[3];
      output_codec::midi(output_codec::Note, release.channel, release.number, 0, true, bytes);
      if (midiReport(bytes, 3)) {
        release.note = false;
      }
    }
  }
}

static bool localReady(bool key) {
  return key ? keyboardReady() : connected && encrypted && subscribedMidi;
}

static void pollLocal(QueueHandle_t queue, bool key) {
  LocalJob job;
  if (xQueuePeek(queue, &job, 0) != pdPASS) {
    return;
  }
  bool sameConnection = job.connectionGeneration == bleGeneration;
#if defined(CLIKKA_TBEAM_SUPREME)
  sameConnection |= key; // USB keyboard is independent of BLE MIDI.
#endif
  Result result = Result::Rejected;
  if (sameConnection && localReady(key) &&
      output_safety::current(paused, job.generation, generation, job.at, millis(),
                             output_safety::LocalTimeoutMs)) {
    if (pauseRelease || resetRelease || !(key ? release.canKey() : release.canMidi())) {
      return; // Leave only this report waiting for its release.
    }
    if (key) {
      bool ok = keyReport(job.bytes[0], job.bytes[1]);
      release.keyboard = true;
      keyAt = millis();
      const String mode = keyboardProtocol->getValue();
      Serial.printf("Keyboard cue: usage=%u %s (HID protocol mode %d)\n", unsigned(job.bytes[0]),
                    ok ? "submitted" : "unconfirmed", mode.length() == 1 ? int(uint8_t(mode[0])) : -1);
      result = ok ? Result::Submitted : Result::Unknown;
    } else {
      result = midiReport(job.bytes, job.size) ? Result::Submitted : Result::Unknown;
      if (job.noteChannel) {
        release.note = true;
        release.channel = job.noteChannel;
        release.number = job.bytes[1];
        midiAt = millis();
      }
    }
  }
  xQueueReceive(queue, &job, 0);
  Completion completion{job.ticket, result};
  xQueueSend(results, &completion, 0);
}

static void localTask(void *) {
  for (;;) {
    pollReleases();
    pollLocal(keyJobs, true);
    pollLocal(midiJobs, false);
    releasing = release.keyboard || release.midi || release.note;
    vTaskDelay(1);
  }
}

static void networkTask(void *) {
  std::unique_ptr<Wifi> wifi;
  WifiRetry retry;
  // Keep payloads off the task stack. A slow connect or HTTP reply occupies
  // one socket, leaving other destinations free to progress on every pass.
  static struct {
    Job job;
    socket_output::Sender sender;
  } slots[ActionSequence::MaxActions];
  auto current = [](void *context) {
    auto &j = *static_cast<Job *>(context);
    return output_safety::current(paused, j.generation, wifiGeneration, j.at, millis(),
                                  output_safety::SocketTimeoutMs) && WiFi.status() == WL_CONNECTED;
  };
  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);
  WiFi.onEvent([](WiFiEvent_t event) {
    if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED || event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
      ++wifiGeneration;
      portENTER_CRITICAL(&dnsLock);
      for (size_t i = 0; i < cachedEndpoints.size; ++i) {
        cachedEndpoints.items[i].ready = false;
      }
      portEXIT_CRITICAL(&dnsLock);
    }
  });
  for (;;) {
    Wifi *changed;
    if (xQueueReceive(wifiChanges, &changed, 0) == pdPASS) {
      wifi.reset(changed);
      retry.reset();
      WiFi.disconnect(false, false);
      if (!wifi->empty()) {
        WiFi.mode(WIFI_STA);
      }
    }
    size_t index;
    if (wifi && retry.attempt(wifi->size(), WiFi.status() == WL_CONNECTED, millis(), index)) {
      WiFi.disconnect(false, false);
      const auto &network = (*wifi)[index];
      WiFi.begin(network.ssid, network.password);
    }
    bool pending = false;
    for (auto &slot : slots) {
      auto &job = slot.job;
      if (!slot.sender.busy() && xQueueReceive(jobs, &job, 0) != pdPASS) {
        continue;
      }
      auto sent = slot.sender.poll(job.tcp, job.address, job.port, job.bytes, job.size, current,
                                   &job, job.http);
      if (sent == socket_output::Result::Pending) {
        pending = true;
        continue;
      }
      Result result = sent == socket_output::Result::Sent      ? Result::Sent
                      : sent == socket_output::Result::Unknown ? Result::Unknown
                                                               : Result::Rejected;
      Completion completion{job.ticket, result};
      xQueueSend(results, &completion, 0);
    }
    if (pending) {
      vTaskDelay(1);
    } else {
      ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(10));
    }
  }
}
bool configureName(const char *name) {
  if (!strcmp(currentName, name)) {
    return true;
  }
  auto advertising = server->getAdvertising();
  BLEAdvertisementData advertisement, scanResponse;
  advertisement.setFlags(0x06);
  advertisement.setAppearance(HID_KEYBOARD);
  advertisement.setPartialServices(BLEUUID(uint16_t(0x1812)));
  advertisement.setPartialServices(BLEUUID("03b80e5a-ede8-4b33-a751-6ce34ec4c700"));
  size_t length = ble_name::prefixLength(name);
  String advertised(name, length);
  if (length < strlen(name)) {
    scanResponse.setShortName(advertised);
  } else {
    scanResponse.setName(advertised);
  }
  if (advertisement.getPayload().length() > 31 || scanResponse.getPayload().length() > 31) {
    return false;
  }
  bool wasAdvertising = advertising->isAdvertising();
  if (wasAdvertising && !advertising->stop()) {
    return false;
  }
  // The pinned GAP service permits 31 bytes; scan-response names permit 29.
  String gapName(name, ble_name::prefixLength(name, 31));
  bool ok = ble_svc_gap_device_name_set(gapName.c_str()) == 0 &&
            advertising->setAdvertisementData(advertisement) &&
            advertising->setScanResponseData(scanResponse);
  advertising->setScanResponse(true);
  if (wasAdvertising && !advertising->start()) {
    ok = false;
  }
  if (ok) {
    strlcpy(currentName, name, sizeof(currentName));
  }
  return ok;
}
BLEServer *begin() {
#if defined(CLIKKA_TBEAM_SUPREME)
  usbKeyboard.begin();
#endif
  // NimBLE restores this name at server start and host resync if it is set.
  BLEDevice::init("");
  securityPasskey(100000 + esp_random() % 900000);
  BLEDevice::setSecurityCallbacks(new Security());
  BLESecurity::setAuthenticationMode(true, true, true);
  BLESecurity::setCapability(ESP_IO_CAP_OUT);
  // A bonded host can restore encryption before Arduino delivers onConnect.
  BLESecurity::setForceAuthentication(false);
  server = BLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());
  auto hid = new BLEHIDDevice(server);
  keyboard = hid->inputReport(1);
  keyboardProtocol = hid->protocolMode();
  const uint8_t neutralReport[KeyboardReportSize]{};
  keyboard->setValue(neutralReport, sizeof(neutralReport));
  keyboard->setCallbacks(new Reports());
  hid->outputReport(1)->setValue(neutralReport, 1);
  hid->manufacturer()->setValue("Clikka");
  hid->pnp(2, 0, 0, 0x0100);
  hid->hidInfo(0, 0x03); // RemoteWake and NormallyConnectable
#if defined(CLIKKA_TBEAM_SUPREME)
  int batteryMillivolts = tbeam_supreme::batteryMillivolts();
#else
  int batteryMillivolts = analogReadMilliVolts(pins::BatterySense) * 2;
#endif
  hid->setBatteryLevel(constrain((batteryMillivolts - 3300) / 45, 0, 20) * 5);
  // clang-format off
  static uint8_t keyboardReportDescriptor[] = {
      // Keyboard application collection, report ID 1
      0x05, 0x01, 0x09, 0x06, 0xa1, 0x01, 0x85, 0x01,
      // Input: eight modifier bits (left Ctrl through right GUI)
      0x05, 0x07, 0x19, 0xe0, 0x29, 0xe7, 0x15, 0x00,
      0x25, 0x01, 0x75, 0x01, 0x95, 0x08, 0x81, 0x02,
      // Input: one reserved byte
      0x95, 0x01, 0x75, 0x08, 0x81, 0x01,
      // Output: five LED bits
      0x95, 0x05, 0x75, 0x01, 0x05, 0x08, 0x19, 0x01,
      0x29, 0x05, 0x91, 0x02,
      // Output: three padding bits
      0x95, 0x01, 0x75, 0x03, 0x91, 0x01,
      // Input: six key codes
      0x95, 0x06, 0x75, 0x08, 0x15, 0x00, 0x25, 0x65,
      0x05, 0x07, 0x19, 0x00, 0x29, 0x65, 0x81, 0x00,
      // End collection
      0xc0,
  };
  // clang-format on
  hid->reportMap(keyboardReportDescriptor, sizeof(keyboardReportDescriptor));
  // Register all output services before starting the GATT server.
  if (!hid->deviceInfo()->start() || !hid->hidService()->start() ||
      !hid->batteryService()->start()) {
    return nullptr;
  }
  auto service = server->createService("03b80e5a-ede8-4b33-a751-6ce34ec4c700");
  midi = service->createCharacteristic("7772e5db-3868-4112-a1a9-f2669d106bf3",
                                       BLECharacteristic::PROPERTY_READ |
                                           BLECharacteristic::PROPERTY_WRITE_NR |
                                           BLECharacteristic::PROPERTY_NOTIFY);
  midi->setCallbacks(new Reports());
  if (!service->start()) {
    return nullptr;
  }
  server->start();
  if (!server->isStarted()) {
    return nullptr;
  }
  jobs = xQueueCreate(ActionSequence::MaxActions, sizeof(Job));
  results = xQueueCreate(2 * ActionSequence::MaxActions, sizeof(Completion));
  wifiChanges = xQueueCreate(1, sizeof(Wifi *));
  dnsChanges = xQueueCreate(1, sizeof(Endpoints));
  if (jobs && results && wifiChanges && dnsChanges) {
    if (xTaskCreate(networkTask, "outputs", 4096, nullptr, 1, &networkWorker) != pdPASS) {
      jobs = nullptr;
    }
    if (xTaskCreate(dnsTask, "dns", 4096, nullptr, 1, nullptr) != pdPASS) {
      dnsChanges = nullptr;
    }
  } else {
    jobs = nullptr;
  }
  keyJobs = xQueueCreate(1, sizeof(LocalJob));
  midiJobs = xQueueCreate(1, sizeof(LocalJob));
  if (!results || !keyJobs || !midiJobs ||
      xTaskCreate(localTask, "reports", 4096, nullptr, 1, nullptr) != pdPASS) {
    keyJobs = midiJobs = nullptr;
    releasing = false;
  }
  cloud_output::begin();
  return server;
}
void securityPasskey(uint32_t key) {
  if (!key) {
    return;
  }
  passkey = key;
  BLESecurity::setPassKey(true, key);
}
void clearBonds() {
  pause(true);
  if (connection != NoConnection) {
    server->disconnect(connection);
  }
  bondFault = ble_store_clear() != 0;
  if (bondFault) {
    Serial.println("BLE bond removal failed; reset requires retry");
  }
}
bool bondsCleared() {
  return !bondFault;
}
void setupWindow(bool open) {
  physicalSetup = open;
}
bool forgetWifi() {
  bool ok = WiFi.STA.begin(false) && WiFi.eraseAP();
  WiFi.mode(WIFI_OFF);
  return ok;
}
void configureEndpoints(JsonObjectConst profile) {
  Endpoints endpoints;
  for (const char *event : {"previous", "next"}) {
    for (auto action : profile[event].as<JsonArrayConst>()) {
      const char *host = action["host"] | "";
      IPAddress ip;
      bool network =
          action["type"] == "osc_udp" || action["type"] == "udp" || action["type"] == "tcp" ||
          action["type"] == "propresenter";
      if (!network || action["enabled"] != true || !host[0] || ip.fromString(host)) {
        continue;
      }
      bool found = false;
      for (size_t i = 0; i < endpoints.size; ++i) {
        found |= !strcmp(endpoints.items[i].host, host);
      }
      if (!found && endpoints.size < 16) {
        strlcpy(endpoints.items[endpoints.size++].host, host, 64);
      }
    }
  }
  ++generation;
  ++wifiGeneration;
  portENTER_CRITICAL(&dnsLock);
  cachedEndpoints = endpoints;
  portEXIT_CRITICAL(&dnsLock);
  if (dnsChanges) {
    xQueueOverwrite(dnsChanges, &endpoints);
  }
}
void configureWifi(const std::vector<WifiNetwork> &networks) {
  if (!wifiChanges) {
    return;
  }
  auto value = new Wifi(networks);
  Wifi *old;
  // The main loop is the sole producer; replace any update not consumed yet.
  if (xQueueReceive(wifiChanges, &old, 0) == pdPASS) {
    delete old;
  }
  if (xQueueSend(wifiChanges, &value, 0) != pdPASS) {
    delete value;
  }
}
void pause(bool value) {
  value = value || bondFault;
  if (paused.exchange(value) != value) {
    ++generation;
    ++wifiGeneration;
    if (value) {
      pauseRelease = true;
    }
  }
  cloud_output::pause(value);
}
bool eventActive() {
  return sequence.busy();
}
bool busy() {
  return eventActive() || releasing;
}
void poll() {
  const uint32_t now = millis();
  if (connected) {
    if (newBleConnection.exchange(false)) {
      bluetoothDeadline.reset(now);
    }
    const bool ready = encrypted && (subscribedKey || subscribedMidi);
    if (ready) {
      bleConnectionFailed = false;
    }
    if (bluetoothDeadline.expired(now, ready, physicalSetup)) {
      bluetoothDeadline.reset(now);
      const uint16_t handle = connection;
      if (handle != NoConnection) {
        bleConnectionFailed = true;
        Serial.printf("BLE connection timed out: handle=%u encrypted=%u keyboard=%u midi=%u\n",
                      handle, unsigned(encrypted.load()), unsigned(subscribedKey.load()),
                      unsigned(subscribedMidi.load()));
        server->disconnect(handle);
      }
    }
  }
  static uint32_t advertisingAttemptAt = 0;
  if (uint32_t(now - advertisingAttemptAt) >= 250 && restartAdvertising.exchange(false)) {
    advertisingAttemptAt = now;
    if (!server->getAdvertising()->start()) {
      restartAdvertising = true;
    }
  }
  Completion completion;
  while (results && xQueueReceive(results, &completion, 0) == pdPASS) {
    sequence.complete(completion);
  }
  if (cloud_output::takeResult(completion)) {
    sequence.complete(completion);
  }
  auto ready = [](JsonObjectConst action) {
    if (action["type"] == "lora" && canBroadcast) {
      return canBroadcast();
    }
    if (action["type"] == "ble_keyboard" && keyJobs) {
      return uxQueueSpacesAvailable(keyJobs) != 0;
    }
    if (action["type"] == "ble_midi" && midiJobs) {
      return uxQueueSpacesAvailable(midiJobs) != 0;
    }
    return true;
  };
  sequence.poll(millis(), generation, paused, submitAction, ready);
}
bool takeResult(Result &result) {
  return sequence.takeResult(result);
}
static char eventSourceId[13];
Result submit(JsonObjectConst profile, const radio_broadcast::Packet &packet,
              bool (*lora)(const radio_broadcast::Packet &), bool (*radioReady)()) {
  if (paused) {
    return Result::Rejected;
  }
  eventWifiGeneration = wifiGeneration;
  eventBleGeneration = bleGeneration;
  broadcastAction = lora;
  canBroadcast = radioReady;
  eventPacket = packet;
  const bool next = packet.direction == radio_broadcast::Next;
  snprintf(eventSourceId, sizeof(eventSourceId), "%012llx", (unsigned long long)packet.id);
  if (!eventPacket.name[0]) {
    strlcpy(eventPacket.name, profile["name"] | "Clicker", sizeof(eventPacket.name));
  }
  return sequence.start(profile[next ? "next" : "previous"].as<JsonArrayConst>(), millis(),
                        generation);
}
static Result submitLocal(JsonObjectConst action, Ticket ticket, bool key) {
  QueueHandle_t queue = key ? keyJobs : midiJobs;
  if (!queue || !localReady(key)) {
    return Result::Rejected;
  }
  LocalJob job{};
  job.ticket = ticket;
  job.at = sequence.issuedAt();
  job.generation = generation;
  job.connectionGeneration = eventBleGeneration;
  if (key) {
    job.bytes[0] = action["key"];
    job.bytes[1] = action["modifiers"];
  } else {
    JsonObjectConst mapping = action["midi"];
    const char *type = mapping["type"] | "";
    uint8_t kind;
    if (!strcmp(type, "note")) {
      kind = output_codec::Note;
    } else if (!strcmp(type, "cc")) {
      kind = output_codec::ControlChange;
    } else if (!strcmp(type, "program")) {
      kind = output_codec::ProgramChange;
    } else {
      return Result::Rejected;
    }
    job.size = output_codec::midi(kind, mapping["channel"], mapping["number"], mapping["value"],
                                  false, job.bytes);
    if (!job.size) {
      return Result::Rejected;
    }
    if (kind == output_codec::Note) {
      job.noteChannel = mapping["channel"];
    }
  }
  return xQueueSend(queue, &job, 0) == pdPASS ? Result::Pending : Result::Rejected;
}

static Result submitNetwork(JsonObjectConst action, const char *output, Ticket ticket) {
  if (!jobs || !results) {
    return Result::Rejected;
  }
  JsonString payload = action["payload"].as<JsonString>();
  JsonString addressText = action["osc"].as<JsonString>();
  if ((payload.c_str() && payload.size() != strlen(payload.c_str())) ||
      (addressText.c_str() && addressText.size() != strlen(addressText.c_str()))) {
    return Result::Rejected;
  }
  Job job{};
  job.http = !strcmp(output, "propresenter");
  job.tcp = job.http || !strcmp(output, "tcp");
  const char *host = action["host"] | "";
  job.port = action["port"] | 0;
  IPAddress address;
  if (!host[0] || !job.port || WiFi.status() != WL_CONNECTED || !resolve(host, address)) {
    return Result::Rejected;
  }
  if (!strcmp(output, "osc_udp")) {
    const char *address = action["osc"] | "";
    int value = action["midi"]["value"] | 0;
    if (value == 1 && (!strcmp(address, "/clikka/next") || !strcmp(address, "/clikka/previous"))) {
      job.size = output_codec::remoteOsc(address, eventSourceId, eventPacket.name, job.bytes, sizeof(job.bytes));
    } else {
      job.size = output_codec::osc(address, value, job.bytes, sizeof(job.bytes));
    }
  } else if (job.http) {
    job.size = output_codec::propresenter(eventPacket.direction == radio_broadcast::Next, host,
                                         job.port, job.bytes, sizeof(job.bytes));
  } else if (job.tcp || !strcmp(output, "udp")) {
    job.size = output_codec::raw(action["payload"] | "", job.tcp, job.bytes, sizeof(job.bytes));
  }
  if (!job.size) {
    return Result::Rejected;
  }
  job.at = sequence.issuedAt();
  job.address = uint32_t(address);
  job.generation = eventWifiGeneration;
  job.ticket = ticket;
  if (xQueueSend(jobs, &job, 0) != pdPASS) {
    return Result::Rejected;
  }
  xTaskNotifyGive(networkWorker);
  return Result::Pending;
}

static Result submitAction(JsonObjectConst action, Ticket ticket) {
  const char *output = action["type"] | "";
  if (!strcmp(output, "lora")) {
    return broadcastAction && broadcastAction(eventPacket) ? Result::Sent : Result::Rejected;
  }
  if (!strcmp(output, "usb_companion")) {
    char line[384];
    const auto length = serial_cue::encode(eventPacket, sequence.issuedAt(), line);
    if (!length || !Serial) return Result::Rejected;
    return Serial.write((const uint8_t *)line, length) == length ? Result::Sent : Result::Unknown;
  }
  const bool key = !strcmp(output, "ble_keyboard");
  if (key || !strcmp(output, "ble_midi")) {
    return submitLocal(action, ticket, key);
  }
  if (!strcmp(output, "cloud")) {
    return cloud_output::submit(eventPacket, sequence.issuedAt(), ticket);
  }
  return submitNetwork(action, output, ticket);
}
} // namespace outputs
