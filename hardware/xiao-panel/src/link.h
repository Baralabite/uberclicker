#pragma once
#include <Preferences.h>
#include <RadioLib.h>
#include <bootloader_random.h>
#include <esp_random.h>

#include "radio_counters.h"
#include "radio_pairing.h"

namespace panel {
using radio_pairing::State;
SX1262 radio = new Module(41, 39, 42, 40);
radio_pairing::Session session;
radio_broadcast::Key key;
Preferences store;
uint64_t id;
uint32_t epoch, seq, lastFrame, started;
bool ready, sending, announced;
State shown = State::Off;
uint8_t pending;
char command[16];
size_t used;

void halt() {
  ready = false;
  radio.standby();
  Serial.println("Radio or storage failure. Check kit and restart.");
}

bool commit(bool tx, uint64_t peer, radio_pairing::Group& group) {
  if (!tx || !peer) return false;
  if (!key.valid()) {
    radio_broadcast::Key fresh;
    esp_fill_random(fresh.bytes, sizeof fresh.bytes);
    if (!fresh.valid() ||
        store.putBytes("group", fresh.bytes, sizeof fresh.bytes) !=
            sizeof fresh.bytes)
      return false;
    key = fresh;
  }
  epoch = radio_broadcast::reserveBoot();
  if (!epoch) return false;
  seq = 0;
  group.key = key;
  group.floor = uint64_t(epoch) << 32;
  group.longRange = false;
  return true;
}

void begin() {
  id = ESP.getEfuseMac() & 0xffffffffffffULL;
  if (!id || !store.begin("panel", false)) return;
  if (store.isKey("group")) {
    if (store.getBytes("group", key.bytes, sizeof key.bytes) !=
            sizeof key.bytes ||
        !key.valid())
      return;
    epoch = radio_broadcast::reserveBoot();
    if (!epoch) return;
  }
  SPI.begin(7, 8, 9, 41);
  pinMode(38, OUTPUT);
  digitalWrite(38, LOW);
  if (radio.begin(917.0, 125.0, 7, 5, RADIOLIB_SX126X_SYNC_WORD_PRIVATE, 0, 8,
                  1.8) != RADIOLIB_ERR_NONE)
    return;
  radio.setRfSwitchPins(38, RADIOLIB_NC);
  ready = radio.setDio2AsRfSwitch(true) == 0 && radio.setCRC(2) == 0;
  // Only this external SX1262 is used. ESP Wi-Fi, BLE, ADC and I2S stay off.
  if (ready) bootloader_random_enable();
}

void send(const uint8_t* data, size_t size) {
  if (radio.standby() != 0 || radio.startTransmit(data, size) != 0)
    return halt();
  sending = true;
  started = lastFrame = millis();
}

void emitCue(uint8_t direction) {
  if (!epoch || seq == UINT32_MAX) return halt();
  radio_broadcast::Packet packet;
  packet.id = id;
  packet.boot = epoch;
  packet.sequence = ++seq;
  packet.direction = direction;
  strlcpy(packet.name, "XIAO panel", sizeof packet.name);
  uint8_t bytes[radio_broadcast::Size];
  if (!radio_broadcast::encode(packet, key, bytes)) return halt();
  send(bytes, sizeof bytes);
}

void runCommand() {
  if (!ready) {
    Serial.println("Not ready. Check mezzanine, USB and NVS.");
    return;
  }
  if (!strcmp(command, "status")) {
    Serial.println(session.active() ? "Pairing active"
                   : key.valid()    ? "Group stored"
                                    : "Ready, unpaired");
    shown = State::Off;
  } else if (!strcmp(command, "pair") && !session.active()) {
    pending = 0;
    session.start(true, id, millis(), commit);
    shown = State::Off;
    if (radio.startReceive() != 0) halt();
  } else if (!strcmp(command, "exit")) {
    session.close();
    pending = 0;
    announced = false;
    radio.standby();
    Serial.println("Pairing closed.");
  } else if (session.displayState(millis()) == State::Compare) {
    char check[7];
    snprintf(check, sizeof check, "%06lu", (unsigned long)session.code());
    if (!strcmp(command, check))
      session.confirm(millis());
    else {
      session.fail();
      Serial.println("Mismatch. Cancel on receiver.");
    }
  } else
    Serial.println("Commands: status / pair / exit");
}

void tick(uint8_t event) {
  if (event && ready && !session.active() && key.valid()) {
    if (!pending)
      pending = event;
    else
      Serial.println("Busy. Extra tap dropped.");
  }
  if (sending) {
    if (!digitalRead(39)) {
      if (millis() - started > 1200) {
        sending = false;
        halt();
      }
      return;
    }
    sending = false;
    if (radio.finishTransmit() != 0 ||
        (session.active() && radio.startReceive() != 0))
      return halt();
  }
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (used) {
        command[used] = 0;
        runCommand();
        used = 0;
      }
    } else if (used < sizeof command - 1)
      command[used++] = c;
    else
      command[0] = '!';
  }
  if (!ready) return;
  if (session.active()) {
    if (digitalRead(39)) {
      uint8_t bytes[radio_pairing::MaxSize];
      size_t n = radio.getPacketLength();
      int status = radio.readData(bytes, min(n, sizeof bytes));
      if (!status && n && n <= sizeof bytes)
        session.receive(bytes, n, millis());
      if (radio.startReceive() != 0) return halt();
    }
    radio_pairing::Frame frame;
    if (session.poll(millis(), frame)) send(frame.bytes, frame.size);
    State state = session.displayState(millis());
    if (state != shown) {
      shown = state;
      if (state == State::Compare)
        Serial.printf(
            "Compare %06lu. Type the six digits from RX only if identical.\n",
            (unsigned long)session.code());
      else if (state == State::Saved)
        Serial.println("Paired. Close RX first, then type exit.");
      else if (state == State::Failed || state == State::Unconfirmed)
        Serial.println("Pairing incomplete. Type exit.");
      else if (state == State::Searching)
        Serial.println("Searching for Clikka RX...");
      else
        Serial.println("Waiting for receiver confirmation...");
    }
  } else if (key.valid()) {
    // A fresh receiver uses its first authenticated packet as a baseline.
    if (!announced || (!pending && millis() - lastFrame >= 11000)) {
      announced = true;
      emitCue(radio_broadcast::Beacon);
    } else if (pending) {
      emitCue(pending == 1 ? radio_broadcast::Next : radio_broadcast::Previous);
      pending = 0;
    }
  }
}
}  // namespace panel
