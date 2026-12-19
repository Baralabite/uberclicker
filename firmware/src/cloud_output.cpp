#include "cloud_output.h"
#include "cloud_clock.h"
#include "output_codec.h"
#include "output_safety.h"
#include <WebSocketsClient.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <Preferences.h>
#include <atomic>
#include <time.h>

extern const uint8_t cloud_ca_start[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t cloud_ca_end[] asm("_binary_x509_crt_bundle_end");

namespace cloud_output {
namespace {
struct Config {
  char room[33], token[65], name[25];
  bool enabled;
};
struct LinkStatus {
  char code[9];
};
QueueHandle_t linkStatus;
void linkCode(const char *code) {
  LinkStatus status{};
  strlcpy(status.code, code, sizeof(status.code));
  if (linkStatus) {
    xQueueOverwrite(linkStatus, &status);
  }
}
bool validHex(const String &value, unsigned length) {
  if (value.length() != length) {
    return false;
  }
  for (char c : value) {
    if (!isxdigit(c)) {
      return false;
    }
  }
  return true;
}
bool accountCredentials(Config &config) {
  Preferences preferences;
  if (!preferences.begin("uc-cloud", false)) {
    return false;
  }
  String saved = preferences.getString("identity", "");
  if (saved.isEmpty()) {
    char bytes[98];
    for (unsigned i = 0; i < 97; ++i) {
      bytes[i] = "0123456789abcdef"[esp_random() & 15];
    }
    bytes[32] = ':';
    bytes[97] = 0;
    saved = bytes;
    if (preferences.putString("identity", saved) != saved.length()) {
      preferences.end();
      return false;
    }
  }
  preferences.end();
  if (saved.length() != 97 || saved[32] != ':' || !validHex(saved.substring(0, 32), 32) ||
      !validHex(saved.substring(33), 64)) {
    return false;
  }
  strlcpy(config.room, saved.substring(0, 32).c_str(), sizeof(config.room));
  strlcpy(config.token, saved.substring(33).c_str(), sizeof(config.token));
  return true;
}
bool registerAccount(const Config &config, const char *transmitterId) {
  NetworkClientSecure client;
  client.setCACertBundle(cloud_ca_start, cloud_ca_end - cloud_ca_start);
  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(5000);
  if (!http.begin(client, "https://api.clikka.org/v1/clickers")) {
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  JsonDocument body;
  body["id"] = config.room;
  body["token"] = config.token;
  body["name"] = config.name;
  body["transmitterId"] = transmitterId;
  String payload;
  serializeJson(body, payload);
  const int status = http.POST(payload);
  http.end();
  Serial.printf("Cloud: registration HTTP %d\n", status);
  return status == 200 || status == 201;
}
struct Job {
  radio_broadcast::Packet packet;
  uint32_t at, epoch;
  outputs::Ticket ticket;
};
QueueHandle_t changes, jobs, results;
std::atomic<bool> paused{true}, online{false}, active{false};
std::atomic<bool> accountLinked{false};
std::atomic<uint32_t> epoch{0};
std::atomic<int8_t> batteryPercent{-1};
WebSocketsClient socket;
Clock clockState;
bool awaitingResult = false, waitingToSend = false;
bool batteryTelemetry = false;
// -1 is an unavailable reading. -2 means no report has been sent on this connection.
int8_t reportedBattery = -2;
uint32_t lastBatteryAttempt = 0;
Job queuedJob{};
uint32_t sequenceNumber = 0, syncStarted = 0, lastSync = 0;
String session, expectedResultId;
char remoteId[13], remoteName[25];

void finish(outputs::Result result) {
  outputs::Completion completion{queuedJob.ticket, result};
  awaitingResult = false;
  waitingToSend = false;
  xQueueOverwrite(results, &completion);
}
bool requestClockSync() {
  syncStarted = millis();
  lastSync = syncStarted;
  JsonDocument sync;
  sync["v"] = 1;
  sync["type"] = "sync";
  sync["nonce"] = syncStarted;
  sync["transmitterId"] = remoteId;
  sync["transmitterName"] = remoteName;
  String message;
  serializeJson(sync, message);
  return socket.sendTXT(message);
}

void onSocketEvent(WStype_t type, uint8_t *payload, size_t length) {
  if (type == WStype_DISCONNECTED) {
    Serial.printf("Cloud: WebSocket disconnected (%.*s)\n", int(length < 80 ? length : 80),
                  payload ? reinterpret_cast<const char *>(payload) : "");
    online = false;
    accountLinked = false;
    clockState.synced = false;
    batteryTelemetry = false;
    ++epoch;
    linkCode("");
    if (awaitingResult) {
      finish(outputs::Result::Unknown);
    } else if (waitingToSend) {
      finish(outputs::Result::Rejected);
    }
    return;
  }
  if (type == WStype_CONNECTED) {
    batteryTelemetry = false;
    Serial.println("Cloud: WebSocket connected");
    return;
  }
  if (type != WStype_TEXT) {
    return;
  }
  if (length > 512) {
    socket.disconnect();
    return;
  }
  JsonDocument message;
  if (deserializeJson(message, payload, length) || message["v"] != 1) {
    socket.disconnect();
    return;
  }
  if (message["type"] == "pairing") {
    const char *code = message["code"] | "";
    if (strlen(code) == 8) {
      accountLinked = false;
      linkCode(code);
      Serial.println("Cloud: pairing code received");
    }
  } else if (message["type"] == "linked") {
    accountLinked = true;
    linkCode("");
    Serial.println("Cloud: account linked");
  } else if (message["type"] == "ready") {
    session = message["session"].as<String>();
    sequenceNumber = 0;
    if (session.length() != 32) {
      socket.disconnect();
      return;
    }
    batteryTelemetry = message["batteryTelemetry"] | false;
    reportedBattery = -2;
    lastBatteryAttempt = millis() - 1000;
    requestClockSync();
  } else if (message["type"] == "sync" && message["nonce"].is<uint32_t>() &&
             message["nonce"] == syncStarted && message["now"].is<int64_t>()) {
    online = clockState.sync(message["now"].as<int64_t>(), syncStarted, millis());
    Serial.printf("Cloud: clock sync %s\n", online ? "ready" : "rejected");
  } else if (message["type"] == "result" && awaitingResult && message["id"] == expectedResultId) {
    const char *status = message["status"] | "";
    finish(!strcmp(status, "submitted")  ? outputs::Result::Submitted
           : !strcmp(status, "rejected") ? outputs::Result::Rejected
                                         : outputs::Result::Unknown);
  }
}
void pollClicks() {
  if (awaitingResult &&
      !output_safety::current(paused, queuedJob.epoch, epoch, queuedJob.at, millis())) {
    finish(outputs::Result::Unknown);
  }
  if (!awaitingResult && !waitingToSend && xQueueReceive(jobs, &queuedJob, 0) == pdPASS) {
    waitingToSend = true;
    // Refresh a stale clock only on a real click. Idle connections send free protocol pings only.
    if (socket.isConnected() && uint32_t(millis() - lastSync) > 300000) {
      online = false;
      clockState.synced = false;
      if (!requestClockSync()) {
        finish(outputs::Result::Rejected);
      }
    }
  }
  if (waitingToSend &&
      !output_safety::current(paused, queuedJob.epoch, epoch, queuedJob.at, millis())) {
    finish(outputs::Result::Rejected);
  }
  if (waitingToSend && online) {
    Job job = queuedJob;
    waitingToSend = false;
    int64_t at = clockState.at(job.at, millis());
    if (!online || !socket.isConnected() || !at || sequenceNumber == UINT32_MAX ||
        !output_safety::current(paused, job.epoch, epoch, job.at, millis())) {
      finish(outputs::Result::Rejected);
    } else {
      ++sequenceNumber;
      expectedResultId = session + ":" + String(sequenceNumber);
      awaitingResult = true;
      char message[192];
      if (!output_codec::cloudClick(job.packet, sequenceNumber, at, message, sizeof(message))) {
        finish(outputs::Result::Rejected);
      } else if (!socket.sendTXT(message) && awaitingResult) {
        finish(outputs::Result::Unknown);
      }
    }
  }
}
void pollBattery() {
  const int8_t percent = batteryPercent.load();
  if (!batteryTelemetry || !socket.isConnected() || active || percent == reportedBattery ||
      uint32_t(millis() - lastBatteryAttempt) < 1000) {
    return;
  }
  lastBatteryAttempt = millis();
  JsonDocument report;
  report["v"] = 1;
  report["type"] = "battery";
  if (percent < 0) {
    report["batteryPercent"] = nullptr;
  } else {
    report["batteryPercent"] = percent;
  }
  String message;
  serializeJson(report, message);
  if (socket.sendTXT(message)) {
    reportedBattery = percent;
  }
}

void cloudTask(void *) {
  Config config{};
  bool socketStarted = false, ntpStarted = false, usesDeviceAccount = false, registered = false;
  uint32_t retryAt = 0;
  snprintf(remoteId, sizeof(remoteId), "%012llx",
           (unsigned long long)(ESP.getEfuseMac() & 0xffffffffffffULL));
  socket.onEvent(onSocketEvent);
  socket.setReconnectInterval(3000);
  socket.enableHeartbeat(20000, 5000, 2);
  for (;;) {
    Config next;
    if (xQueueReceive(changes, &next, 0) == pdPASS) {
      socket.disconnect();
      socketStarted = false;
      online = false;
      accountLinked = false;
      clockState.synced = false;
      if (awaitingResult) {
        finish(outputs::Result::Unknown);
      } else if (waitingToSend) {
        finish(outputs::Result::Rejected);
      }
      config = next;
      strlcpy(remoteName, config.name, sizeof(remoteName));
      usesDeviceAccount = config.enabled && !config.room[0];
      registered = !usesDeviceAccount;
      retryAt = 0;
      linkCode("");
      if (usesDeviceAccount && !accountCredentials(config)) {
        config.enabled = false;
      }
    }
    if (WiFi.status() != WL_CONNECTED || !config.enabled) {
      if (socketStarted) {
        socket.disconnect();
      }
      socketStarted = false;
      online = false;
      accountLinked = false;
      clockState.synced = false;
    } else if (time(nullptr) < 1704067200) {
      if (!ntpStarted) {
        configTime(0, 0, "time.cloudflare.com", "pool.ntp.org");
        ntpStarted = true;
      }
    } else {
      if (!registered && (!retryAt || int32_t(millis() - retryAt) >= 0)) {
        registered = registerAccount(config, remoteId);
        retryAt = millis() + 60000;
      }
      if (!registered) {
        vTaskDelay(pdMS_TO_TICKS(50));
        continue;
      }
      if (!socketStarted) {
        char path[96], authorization[72];
        snprintf(path, sizeof(path), "/v1/rooms/%s/tx", config.room);
        snprintf(authorization, sizeof(authorization), "Bearer %s", config.token);
        // Always verify the server certificate using the ESP32's bundled trust roots.
        socket.beginSslWithBundle("api.clikka.org", 443, path, cloud_ca_start,
                                  cloud_ca_end - cloud_ca_start, "");
        socket.setAuthorization(authorization);
        socketStarted = true;
      }
      socket.loop();
    }
    pollClicks();
    pollBattery();
    vTaskDelay(pdMS_TO_TICKS(5));
  }
}
} // namespace
bool begin() {
  linkStatus = xQueueCreate(1, sizeof(LinkStatus));
  changes = xQueueCreate(1, sizeof(Config));
  jobs = xQueueCreate(1, sizeof(Job));
  results = xQueueCreate(1, sizeof(outputs::Completion));
  if (linkStatus && changes && jobs && results &&
      xTaskCreate(cloudTask, "cloud", 8192, nullptr, 1, nullptr) == pdPASS) {
    return true;
  }
  jobs = nullptr;
  return false;
}
void configure(const String &room, const String &token, bool enabled, const String &name) {
  ++epoch;
  online = false;
  accountLinked = false;
  Config config{};
  strlcpy(config.room, room.c_str(), sizeof(config.room));
  strlcpy(config.token, token.c_str(), sizeof(config.token));
  strlcpy(config.name, name.isEmpty() ? "M5 clicker" : name.c_str(), sizeof(config.name));
  config.enabled = enabled && ((room.isEmpty() && token.isEmpty()) ||
                               (room.length() == 32 && token.length() == 64));
  if (changes) {
    xQueueOverwrite(changes, &config);
  }
}
void pause(bool value) {
  if (paused.exchange(value) != value) {
    ++epoch;
  }
}
void setBatteryPercent(int8_t percent) {
  batteryPercent = percent;
}
outputs::Result submit(const radio_broadcast::Packet &packet, uint32_t issuedAt, outputs::Ticket ticket) {
  if (!jobs || !results || paused || !online || active.exchange(true)) {
    return outputs::Result::Rejected;
  }
  Job job{packet, issuedAt, epoch, ticket};
  if (xQueueSend(jobs, &job, 0) != pdPASS) {
    active = false;
    return outputs::Result::Rejected;
  }
  return outputs::Result::Pending;
}
bool takeResult(outputs::Completion &result) {
  if (!results || xQueueReceive(results, &result, 0) != pdPASS) {
    return false;
  }
  active = false;
  return true;
}
bool connected() {
  return online;
}
bool linked() {
  return accountLinked;
}
void pairingCode(char *code, size_t size) {
  LinkStatus status{};
  if (linkStatus) {
    xQueuePeek(linkStatus, &status, 0);
  }
  strlcpy(code, status.code, size);
}
bool forgetAccount() {
  Preferences preferences;
  if (!preferences.begin("uc-cloud", false)) {
    return false;
  }
  const bool cleared = preferences.clear();
  preferences.end();
  return cleared;
}
} // namespace cloud_output
