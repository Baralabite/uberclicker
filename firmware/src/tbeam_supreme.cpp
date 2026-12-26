#if defined(CLIKKA_TBEAM_SUPREME)
#include "tbeam_supreme.h"
#include "board_pins.h"
#include <Adafruit_SH110X.h>
#include <Wire.h>
#include <XPowersAXP2101.tpp>

namespace tbeam_supreme {
namespace {
XPowersAXP2101 pmu;
Adafruit_SH1106G oled(128, 64, &Wire);
bool displayReady = false;
}

bool begin() {
  pinMode(pins::BootButton, INPUT_PULLUP);
  if (!pmu.begin(Wire1, AXP2101_SLAVE_ADDRESS, pins::PmuSda, pins::PmuScl)) {
    return false;
  }
  pmu.disableALDO4(); // GNSS
  pmu.setALDO1Voltage(3300);
  pmu.setALDO3Voltage(3300);
  pmu.enableALDO1(); // display
  pmu.enableALDO3(); // SX1262
  pmu.enableBattDetection();
  pmu.enableBattVoltageMeasure();
  delay(100);
  return pmu.isEnableALDO3();
}

bool beginDisplay() {
  if (!Wire.begin(pins::DisplaySda, pins::DisplayScl)) {
    return false;
  }
  for (uint8_t address : {0x3c, 0x3d}) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      displayReady = oled.begin(address, false);
      if (displayReady) {
        break;
      }
    }
  }
  if (displayReady) {
    oled.setRotation(2); // 180 degrees
    oled.setTextColor(SH110X_WHITE);
    oled.setTextWrap(false);
  }
  return displayReady;
}

int batteryMillivolts() {
  return pmu.isBatteryConnect() ? pmu.getBattVoltage() : 0;
}

device_ui::Action pollButton(bool setup, radio_pairing::State pairing, ota_update::State update) {
  using device_ui::Action;
  static bool raw = digitalRead(pins::BootButton) == LOW;
  static bool pressed = raw;
  static bool armed = !raw;
  static radio_pairing::State pressedIn = radio_pairing::State::Off;
  static ota_update::State pressedUpdate = ota_update::State::Off;
  static uint32_t changed = millis(), downAt = changed;
  const uint32_t now = millis();
  const bool level = digitalRead(pins::BootButton) == LOW;
  if (level != raw) {
    raw = level;
    changed = now;
  }
  if (pressed != raw && uint32_t(now - changed) >= 25) {
    pressed = raw;
    if (pressed) {
      downAt = now;
      pressedIn = pairing;
      pressedUpdate = update;
    } else if (!armed) {
      armed = true;
    } else if (pressedIn == pairing && pressedUpdate == update) {
      return released(setup, pairing, now - downAt, update);
    }
  }
  return Action::None;
}

void display(const device_ui::Snapshot &snapshot, bool usbReady) {
  if (!displayReady) {
    return;
  }
  const device_ui::ReceiverLink *transmitter = nullptr;
  for (const auto &row : snapshot.receivers) {
    if (row.paired && !strcmp(row.deviceId, snapshot.cueReceiverId)) {
      transmitter = &row;
      break;
    }
  }
  char heading[22] = "Clikka RX";
  char label[22] = {};
  char detail[22] = {};
  char status[22] = {};
  const char *hint = "";
  if (snapshot.recoveryRequired) {
    strlcpy(label, "Recovery required", sizeof(label));
    strlcpy(status, "Cues disabled", sizeof(status));
  } else if (snapshot.update.state != ota_update::State::Off) {
    using ota_update::State;
    const auto &update = snapshot.update;
    strlcpy(heading, "Firmware update", sizeof(heading));
    const char *version = update.version[0] ? update.version : CLIKKA_VERSION;
    snprintf(label, sizeof(label), "%.21s", version);
    if (strlen(version) > 21) {
      strlcpy(detail, version + 21, sizeof(detail));
    }
    switch (update.state) {
    case State::Available:
      strlcpy(status, snapshot.battery == device_ui::Battery::Low ? "Battery low" : "Update available", sizeof(status));
      hint = snapshot.battery == device_ui::Battery::Low ? "Tap:Exit Recharge" : "Hold:Install Tap:Exit";
      break;
    case State::Checking:
      strlcpy(status, "Checking...", sizeof(status));
      break;
    case State::Installing:
    case State::Restarting:
      strlcpy(status, update.detail, sizeof(status));
      hint = "Keep power connected";
      break;
    case State::Current:
      strlcpy(status, "Already installed", sizeof(status));
      hint = "Tap:Check Hold:Exit";
      break;
    case State::Failed:
      strlcpy(label, "Update failed", sizeof(label));
      snprintf(detail, sizeof(detail), "%.21s", update.detail);
      if (strlen(update.detail) > 21) {
        strlcpy(status, update.detail + 21, sizeof(status));
      }
      hint = "Tap:Retry Hold:Exit";
      break;
    default:
      strlcpy(status, "Wi-Fi required", sizeof(status));
      hint = "Tap:Check Hold:Exit";
      break;
    }
  } else if (snapshot.radioPairing != radio_pairing::State::Off) {
    using radio_pairing::State;
    strlcpy(heading, "LoRa pairing", sizeof(heading));
    auto state = snapshot.radioPairing;
    if (snapshot.pairingFull) {
      strlcpy(label, "RX list full", sizeof(label));
      strlcpy(detail, "Saved pairings kept", sizeof(detail));
      hint = "Cancel TX / Tap exit";
    } else if (state == State::Compare || state == State::Waiting) {
      strlcpy(label, "Compare both screens", sizeof(label));
      snprintf(detail, sizeof(detail), "Code: %06lu", (unsigned long)snapshot.comparisonCode);
      strlcpy(status, state == State::Compare ? "Hold 1s if matching" : "Waiting for TX", sizeof(status));
      hint = "Tap to cancel";
    } else if (state == State::Searching) {
      strlcpy(label, "Searching for TX", sizeof(label));
      strlcpy(detail, snapshot.eu868 ? "TX band: 868 MHz" : "TX band: 915 MHz", sizeof(detail));
      hint = "Tap to cancel";
    } else {
      strlcpy(label, state == State::Saved ? "Paired" : "Pairing failed", sizeof(label));
      if (state == State::Saved && snapshot.presetMismatch) {
        strlcpy(detail, snapshot.longRange ? "Set TX to Long range" : "Set TX to Balanced", sizeof(detail));
      }
      hint = "Tap to exit";
    }
  } else if (snapshot.setup != device_ui::Setup::None) {
    strlcpy(label, "USB serial setup", sizeof(label));
    if (snapshot.setup == device_ui::Setup::Editing) {
      strlcpy(detail, "Apply or cancel in app", sizeof(detail));
    } else {
      snprintf(detail, sizeof(detail), "PIN %s", snapshot.setupLine2);
    }
    strlcpy(status, "Cues paused", sizeof(status));
    hint = "Hold BOOT to exit";
  } else {
    static bool showingSignal = false;
    const bool live = transmitter && transmitter->fresh;
    if (live != showingSignal) {
      showingSignal = live;
      Serial.println(live ? "RX display: TX connected" : "RX display: TX signal lost");
    }
    if (transmitter) {
      if (transmitter->fresh) {
        snprintf(label, sizeof(label), "TX connected %d dBm", int(transmitter->rssiDbm));
      } else if (transmitter->checkPreset) {
        strlcpy(label, snapshot.longRange ? "Set TX to Long range" : "Set TX to Balanced", sizeof(label));
      } else {
        strlcpy(label, "Paired / No signal", sizeof(label));
      }
      strlcpy(detail, transmitter->name[0] ? transmitter->name : transmitter->deviceId,
              sizeof(detail));
      hint = "3s Pair / 6s Update";
    } else {
      strlcpy(label, "LoRa", sizeof(label));
      strlcpy(detail, snapshot.needsRadioKey ? "Hold BOOT 3s to pair" :
              snapshot.linkMonitoringAvailable ? "Waiting for TX" : "Radio unavailable",
              sizeof(detail));
      hint = "3s Pair / 6s Update";
    }
    const char *ready = !strcmp(snapshot.output, "usb_companion") ? "USB to Desktop" :
                        !strcmp(snapshot.output, "ble_keyboard") ? "USB keyboard ready" : "USB connected";
    strlcpy(status, usbReady ? ready : "Connect USB host", sizeof(status));
    if (snapshot.batteryPercent >= 0) {
      snprintf(heading, sizeof(heading), "Clikka RX %4d%%", int(snapshot.batteryPercent));
    }
  }
  char content[110];
  snprintf(content, sizeof(content), "%s\n%s\n%s\n%s\n%s", heading, label, detail, status, hint);
  static char previous[sizeof(content)] = {};
  if (!strcmp(previous, content)) {
    return;
  }
  strlcpy(previous, content, sizeof(previous));
  oled.clearDisplay();
  oled.setCursor(0, 0);
  oled.print(heading);
  oled.drawFastHLine(0, 10, oled.width(), SH110X_WHITE);
  oled.setCursor(0, 15);
  oled.print(label);
  oled.setCursor(0, 26);
  oled.print(detail);
  oled.setCursor(0, 40);
  oled.print(status);
  oled.drawFastHLine(0, 51, oled.width(), SH110X_WHITE);
  oled.setCursor(0, 56);
  oled.print(hint);
  oled.display();
}
} // namespace tbeam_supreme
#endif
