#include "device_ui.h"
#include <string.h>
#include <ctype.h>
#include <stdio.h>
#include "device_ui_font.inc"
#ifndef CLIKKA_VERSION
#define CLIKKA_VERSION "1.0.0"
#endif

namespace device_ui {
namespace {
void rect(Frame &f, int x, int y, int w, int h, bool ink = true) {
  for (int yy = y; yy < y + h && yy < 200; ++yy) {
    for (int xx = x; xx < x + w && xx < 200; ++xx) {
      if (xx >= 0 && yy >= 0) {
        uint8_t &p = f.pixels[yy * 25 + xx / 8];
        uint8_t mask = 0x80 >> (xx % 8);
        if (ink) {
          p |= mask;
        } else {
          p &= ~mask;
        }
      }
    }
  }
}
void text(Frame &f, const char *s, int x, int y, int scale = 1, int width = 176, bool ink = true) {
  // Fixed metric clipping with explicit ellipsis; never squeeze labels to fit.
  size_t n = 0;
  while (n < 32 && s[n]) {
    ++n;
  }
  unsigned cells = width / (6 * scale), count = n < cells ? n : cells;
  for (unsigned i = 0; i < count; ++i) {
    char c = n > cells && i >= cells - 3 ? '.' : (char)toupper((unsigned char)s[i]);
    const char *p = strchr(kAlphabet, c);
    unsigned glyph = p ? (unsigned)(p - kAlphabet) : 41; // ? for unsupported UTF-8 bytes
    for (int row = 0; row < 7; ++row) {
      for (int col = 0; col < 5; ++col) {
        if (kGlyphs[glyph][row] & (16 >> col)) {
          rect(f, x + i * 6 * scale + col * scale, y + row * scale, scale, scale, ink);
        }
      }
    }
  }
}
void renderDeviceName(Frame &f, const char *deviceName, int height = 144, int top = 44) {
  char name[33];
  size_t length = 0;
  while (length < 32 && deviceName[length]) {
    ++length;
  }
  memcpy(name, deviceName, length);
  name[length] = 0;
  const char *lines[16];
  unsigned lengths[16], count = 0, longest = 0;
  for (unsigned i = 0; i < length;) {
    while (i < length && name[i] == ' ') {
      ++i;
    }
    if (i == length) {
      break;
    }
    unsigned start = i;
    while (i < length && name[i] != ' ') {
      ++i;
    }
    unsigned n = i - start;
    lines[count] = name + start;
    lengths[count++] = n;
    if (n > longest) {
      longest = n;
    }
    if (i < length) {
      name[i++] = 0;
    }
  }
  if (!count) {
    lines[0] = "Device";
    lengths[0] = longest = 6;
    count = 1;
  }
  char wrapped[16][33];
  unsigned lineCount = 0;
  int scale = 176 / (6 * longest - 1);
  if (scale < 1) {
    scale = 1;
  }
  for (;; --scale) {
    memset(wrapped, 0, sizeof(wrapped));
    lineCount = 0;
    for (unsigned i = 0; i < count; ++i) {
      unsigned used = lineCount ? strlen(wrapped[lineCount - 1]) : 0;
      if (used && (6 * (used + 1 + lengths[i]) - 1) * scale <= 176) {
        wrapped[lineCount - 1][used] = ' ';
        memcpy(wrapped[lineCount - 1] + used + 1, lines[i], lengths[i]);
      } else {
        memcpy(wrapped[lineCount++], lines[i], lengths[i]);
      }
    }
    if ((9 * lineCount - 2) * scale <= unsigned(height) || scale == 1) {
      break;
    }
  }
  int y = top + (height - int(9 * lineCount - 2) * scale) / 2;
  for (unsigned i = 0; i < lineCount; ++i) {
    int cells = (176 + scale) / (6 * scale), length = strlen(wrapped[i]);
    int width = (6 * (length < cells ? length : cells) - 1) * scale;
    text(f, wrapped[i], (200 - width) / 2, y, scale, cells * 6 * scale);
    y += 9 * scale;
  }
}
uint8_t receiverMask(const Snapshot &s) {
  uint8_t mask = 0;
  if (!s.receiverRosterKnown) {
    return mask;
  }
  for (unsigned i = 0; i < 8; ++i) {
    if (!s.receivers[i].paired || !s.receivers[i].deviceId[0]) {
      continue;
    }
    bool duplicate = false;
    for (unsigned j = 0; j < i; ++j) {
      if ((mask & (1u << j)) && !strncmp(s.receivers[i].deviceId, s.receivers[j].deviceId, 33)) {
        duplicate = true;
      }
    }
    if (!duplicate) {
      mask |= 1u << i;
    }
  }
  return mask;
}
unsigned signalBars(int16_t dbm) {
  return dbm <= -115 ? 1 : dbm <= -100 ? 2 : dbm <= -85 ? 3 : 4;
}

enum class ModeIcon { Bluetooth, Wifi, Keyboard, Midi, Osc, Udp, Tcp };
void modeIcon(Frame &f, ModeIcon mode, int x, bool connected = true) {
  static const uint16_t pixels[][12] = {
      {0x040, 0x060, 0x050, 0x248, 0x150, 0x0e0, 0x0e0, 0x150, 0x248, 0x050, 0x060, 0x040},
      {0, 0x3fc, 0xc03, 0x801, 0, 0x1f8, 0x204, 0, 0x0f0, 0, 0x060, 0x060},
      {0, 0xfff, 0x801, 0xd55, 0x801, 0xaaa, 0x801, 0x9f9, 0x801, 0xfff, 0, 0},
      {0x1f8, 0x606, 0x801, 0x801, 0xa05, 0x891, 0x861, 0x801, 0x801, 0x606, 0x1f8, 0},
      {0, 0, 0x180, 0x240, 0x420, 0x801, 0x801, 0x012, 0x00c, 0, 0, 0},
      {0, 0xf80, 0x880, 0x890, 0x898, 0x8fc, 0x898, 0x890, 0x880, 0xf80, 0, 0},
      {0, 0x3c0, 0x420, 0x420, 0x5e0, 0x492, 0x492, 0x07a, 0x042, 0x042, 0x03c, 0}};
  for (unsigned y = 0; y < 12; ++y) {
    for (unsigned col = 0; col < 12; ++col) {
      if (pixels[unsigned(mode)][y] & (0x800 >> col)) {
        rect(f, x + col, 16 + y, 1, 1);
      }
    }
  }
  if (!connected) {
    for (int i = 0; i < 12; ++i) {
      rect(f, x + i, 27 - i, 1, 1);
    }
  }
}
void statusBar(Frame &f, const Snapshot &s) {
  bool local = s.role == Role::Rx || s.route == Route::Direct;
  bool keyboard = !strcmp(s.output, "ble_keyboard") || !strcmp(s.output, "BLE keyboard");
  bool midi = !strcmp(s.output, "ble_midi"), osc = !strcmp(s.output, "osc_udp");
  bool udp = !strcmp(s.output, "udp");
  bool tcp = !strcmp(s.output, "tcp");
  bool lan = !strcmp(s.output, "lan");
  bool network = osc || udp || tcp || lan;
  char percent[6];
  if (s.batteryPercent >= 0 && s.batteryPercent <= 100) {
    snprintf(percent, sizeof(percent), "%d%%", s.batteryPercent);
  } else {
    strcpy(percent, "--%");
  }
  text(f, percent, 188 - int(strlen(percent)) * 6, 20, 1, 24);
  int x = 146;
  if (local && (keyboard || midi || osc || udp || tcp)) {
    modeIcon(f,
             keyboard ? ModeIcon::Keyboard
             : midi   ? ModeIcon::Midi
             : osc    ? ModeIcon::Osc
             : udp    ? ModeIcon::Udp
                      : ModeIcon::Tcp,
             x);
    x -= 16;
  }
  if (local && (keyboard || midi)) {
    using output_safety::BluetoothStatus;
    modeIcon(f, ModeIcon::Bluetooth, x,
             s.bluetooth == BluetoothStatus::Disabled || s.bluetooth == BluetoothStatus::Ready);
    x -= 16;
  }
  if ((local && network) || s.wifiConnected) {
    modeIcon(f, ModeIcon::Wifi, x, s.wifiConnected);
    x -= 16;
  }
  unsigned bars = s.role == Role::Tx && !s.needsRadioKey ? 4 : 0;
  if (s.role == Role::Rx) {
    for (const auto &p : s.receivers) {
      if (p.paired && p.fresh && p.signalValid && !strcmp(p.deviceId, s.cueReceiverId) &&
          p.rssiDbm >= -160 && p.rssiDbm <= 0) {
        bars = signalBars(p.rssiDbm);
      }
    }
  }
  for (unsigned i = 0; i < 4; ++i) {
    int height = 3 + 2 * i;
    rect(f, x + 3 * i, 27 - (i < bars ? height : 1), 2, i < bars ? height : 1);
  }
  text(f, s.recoveryRequired ? "DEVICE" : s.deviceName, 12, 20, 1, x - 18);
  rect(f, 12, 34, 176, 1);
}
void footer(Frame &f, const char *a, const char *b) {
  rect(f, 12, 166, 176, 1);
  text(f, a, 12, 175);
  text(f, b, 12, 188);
}
void title(Frame &f, const char *s) {
  text(f, s, 12, 46, 2);
}
void row(Frame &f, const char *s, unsigned rowNo, unsigned selected, bool compact = false) {
  int y = compact ? 65 + rowNo * 14 : 77 + rowNo * 21;
  if (rowNo == selected) {
    rect(f, 12, y - 4, 176, compact ? 14 : 18);
  }
  text(f, s, 18, y, 1, 164, rowNo != selected);
}
} // namespace
ReceiverSummary summarizeReceivers(const Snapshot &s) {
  ReceiverSummary summary;
  summary.rosterKnown = s.receiverRosterKnown;
  summary.monitoring = s.linkMonitoringAvailable;
  uint8_t mask = receiverMask(s);
  int32_t total = 0;
  for (unsigned i = 0; i < 8; ++i) {
    if (mask & (1u << i)) {
      const auto &peer = s.receivers[i];
      ++summary.paired;
      if (s.linkMonitoringAvailable && peer.state == ReceiverState::Connected && peer.fresh) {
        ++summary.connected;
        if (peer.signalValid && peer.rssiDbm >= -160 && peer.rssiDbm <= 0) {
          total += peer.rssiDbm;
          ++summary.samples;
        }
      } else if (s.linkMonitoringAvailable && peer.state == ReceiverState::Offline) {
        ++summary.offline;
      } else {
        ++summary.unknown;
      }
    }
  }
  if (summary.samples) {
    summary.hasAverage = true;
    summary.averageRssiDbm = total / summary.samples;
    summary.averageBars = signalBars(summary.averageRssiDbm);
  }
  return summary;
}
namespace {
const char *updateHeading(ota_update::State state) {
  using ota_update::State;
  switch (state) {
  case State::Available:
    return "INSTALL EXPERIMENTAL?";
  case State::Current:
    return "ALREADY INSTALLED";
  case State::Checking:
    return "CHECKING FOR UPDATES";
  case State::Installing:
    return "INSTALLING UPDATE";
  case State::Restarting:
    return "RESTARTING";
  case State::Failed:
    return "UPDATE FAILED";
  default:
    return "OTA ENABLED THIS SESSION";
  }
}

void renderFirmwareUpdate(Frame &frame, const Snapshot &snapshot) {
  using ota_update::State;
  auto &update = snapshot.update;
  bool busy = update.state == State::Checking || update.state == State::Installing ||
              update.state == State::Restarting;
  title(frame, "Firmware");
  text(frame, updateHeading(update.state), 12, 78);
  const char *version = update.version[0] ? update.version : CLIKKA_VERSION;
  char firstLine[30] = {};
  size_t length = strlen(version);
  memcpy(firstLine, version, length < 29 ? length : 29);
  text(frame, firstLine, 12, 96);
  if (length > 29) {
    text(frame, version + 29, 12, 107);
  }
  text(frame,
       update.state == State::Available && snapshot.battery == Battery::Low
           ? "BATTERY LOW - RECHARGE"
       : update.state == State::Idle ? "CONFIGURE WI-FI IN APP"
                                     : update.detail,
       12, 123);
  text(frame, "CUES PAUSED", 12, 145, 2);
  footer(frame,
         busy                               ? "PLEASE WAIT"
         : update.state == State::Available ? "B1 INSTALL   B2 EXIT"
                                            : "B1 CHECK     B2 EXIT",
         "KEEP POWER CONNECTED");
}

void renderRemoteSetup(Frame &frame, const Snapshot &snapshot) {
  const auto &remote = snapshot.remote;
  title(frame, "Receiver setup");
  text(frame, remote.name[0] ? remote.name : "RECEIVER", 12, 77);
  text(frame, remote.deviceId, 12, 94, 2);
  const char *status = "NO REMOTE RESPONSE", *detail = "STATUS UNKNOWN";
  bool apply = remote.operation == RemoteOperation::Apply;
  if (remote.state == RemoteState::Pending) {
    status = apply ? "APPLY PENDING" : "REMOTE REQUEST PENDING";
    detail = "WAIT FOR RECEIVER RESPONSE";
  } else if (remote.state == RemoteState::Confirmed) {
    status = apply            ? "APPLY CONFIRMED"
             : remote.editing ? "REMOTE EDIT ACTIVE"
                              : "RECEIVER RESPONDED";
    detail = remote.editing ? "RECEIVER CUES PAUSED" : "MATCHED RECEIVER RESPONSE";
  } else if (remote.state == RemoteState::Unreachable) {
    status = apply ? "APPLY UNKNOWN" : "RECEIVER UNREACHABLE";
    detail = apply ? "REREAD BEFORE RETRY" : "NO RESPONSE / STATUS UNKNOWN";
  } else if (remote.state == RemoteState::Unknown) {
    status = apply ? "APPLY UNKNOWN" : "REMOTE OUTCOME UNKNOWN";
    detail = "REREAD BEFORE RETRY";
  } else if (remote.state == RemoteState::Rejected) {
    status = apply ? "APPLY REJECTED" : "REMOTE REQUEST REJECTED";
    detail = "RECEIVER REJECTED REQUEST";
  } else if (remote.state == RemoteState::Cached) {
    status = "CACHED STATUS ONLY";
    detail = "NOT A FRESH RESPONSE";
  } else if (remote.editing) {
    status = "REMOTE EDIT ACTIVE";
    detail = "RECEIVER CUES PAUSED";
  }
  if (remote.operation == RemoteOperation::Result) {
    if (remote.state == RemoteState::Pending) {
      status = "RECEIPT LOOKUP PENDING";
      detail = "NO NEW APPLY SENT";
    } else if (remote.state == RemoteState::Confirmed) {
      status = remote.resultApplied ? "APPLY CONFIRMED" : "APPLY UNKNOWN";
      detail = remote.resultApplied ? "DURABLE RECEIPT MATCHED" : "NO MATCHING STORED RECEIPT";
    } else if (remote.state == RemoteState::Rejected) {
      status = "RECEIPT LOOKUP REJECTED";
      detail = "APPLY OUTCOME STILL UNKNOWN";
    } else if (remote.state != RemoteState::Cached) {
      status = "RECEIPT LOOKUP UNCONFIRMED";
      detail = "APPLY OUTCOME STILL UNKNOWN";
    }
  }
  text(frame, status, 12, 118);
  text(frame, detail, 12, 136);
  text(frame, "CUES PAUSED", 12, 151);
  footer(frame, "CONFIG TARGET ONLY", "CUE ROUTING UNCHANGED");
  if (snapshot.cueReceiverId[0]) {
    rect(frame, 12, 188, 176, 8, false);
    text(frame, "CUE RX", 12, 188);
    text(frame, snapshot.cueReceiverId, 60, 188);
  }
}

const char *bluetoothStatusText(output_safety::BluetoothStatus status) {
  using output_safety::BluetoothStatus;
  switch (status) {
  case BluetoothStatus::Disabled: return "";
  case BluetoothStatus::Waiting: return "BLUETOOTH DISCONNECTED";
  case BluetoothStatus::Connecting: return "BLUETOOTH CONNECTING";
  case BluetoothStatus::Ready: return "BLUETOOTH READY";
  case BluetoothStatus::Failed: return "BLUETOOTH CONNECTION FAILED";
  }
  return "";
}

void renderReceiverHome(Frame &frame, const Snapshot &snapshot) {
  const char *bluetooth = bluetoothStatusText(snapshot.bluetooth);
  const char *cue = snapshot.outcome == Outcome::Rejected ? "CUE SEND FAILED"
                   : snapshot.outcome == Outcome::Unknown ? "CUE SEND UNCONFIRMED"
                                                          : "";
  const bool showStatus = bluetooth[0] || cue[0];
  if (showStatus) {
    footer(frame, bluetooth[0] ? bluetooth : cue, bluetooth[0] ? cue : "");
  }
  unsigned count = 0, selected = 0, single = 0;
  for (unsigned i = 0; i < 8; ++i) {
    if (snapshot.receivers[i].paired && (snapshot.receivers[i].fresh || snapshot.receivers[i].saved)) {
      if (!strcmp(snapshot.receivers[i].deviceId, snapshot.cueReceiverId)) {
        selected = count;
      }
      single = i;
      ++count;
    }
  }
  if (count == 1 && snapshot.receivers[single].fresh &&
      (!snapshot.cueReceiverId[0] || !strcmp(snapshot.receivers[single].deviceId, snapshot.cueReceiverId))) {
    const auto &p = snapshot.receivers[single];
    text(frame, "Receiving:", 40, 46, 2);
    text(frame, "Receiving:", 41, 46, 2);
    renderDeviceName(frame, p.name[0] ? p.name : "Transmitter", showStatus ? 80 : 102, 70);
    char seen[32];
    snprintf(seen, sizeof(seen), "Last Seen: %lus", (unsigned long)p.lastSeenSeconds);
    text(frame, seen, (200 - int(strlen(seen) * 6 - 1)) / 2, showStatus ? 153 : 180);
    return;
  }
  const unsigned rows = showStatus ? 4 : 5;
  unsigned page = selected / rows, item = 0;
  if (count > 1) {
    text(frame, snapshot.longRange ? "All TX / Long range" : "All TX / Balanced", 12, 40);
  }
  for (unsigned i = 0; i < 8; ++i) {
    const auto &p = snapshot.receivers[i];
    if (!p.paired || (!p.fresh && !p.saved)) {
      continue;
    }
    if (item / rows == page) {
      int y = 55 + (item % rows) * 27;
      bool chosen = !strcmp(p.deviceId, snapshot.cueReceiverId);
      if (chosen) {
        rect(frame, 10, y - 3, 180, 26);
      }
      text(frame, p.name[0] ? p.name : "Transmitter", 14, y, 1, 172, !chosen);
      char seen[32];
      snprintf(seen, sizeof(seen), "Last Seen: %lus", (unsigned long)p.lastSeenSeconds);
      text(frame, p.fresh ? seen : p.checkPreset ? "Check TX preset" :
           chosen ? "Waiting for TX" : "Saved", 14, y + 12, 1, 172, !chosen);
    }
    ++item;
  }
  if (!count) {
    text(frame, "Waiting for", 10, 72, 2, 180);
    text(frame, "Transmitters...", 10, 96, 2, 180);
  }
}
void renderRadioPairing(Frame &f, const Snapshot &s) {
  using radio_pairing::State;
  title(f, "LoRa pairing");
  const bool tx = s.role == Role::Tx;
  if (s.pairingFull) {
    text(f, "RX list full", 12, 84, 2);
    text(f, "Saved pairings kept", 12, 124);
    footer(f, "CANCEL ON TX", "EITHER BUTTON: HOME");
  } else if (s.radioPairing == State::Compare || s.radioPairing == State::Waiting) {
    char code[7];
    snprintf(code, sizeof(code), "%06lu", (unsigned long)(s.comparisonCode % 1000000));
    text(f, "Compare both screens", 12, 75);
    text(f, code, 47, 96, 3);
    text(f, tx ? "Share key with receiver?" : "Save this TX?", 12, 138);
    footer(f, s.radioPairing == State::Compare ? "B2 IF BOTH CODES MATCH" : "WAITING FOR OTHER DEVICE",
           "B1 CANCEL / CUES PAUSED");
  } else if (s.radioPairing == State::Searching || s.radioPairing == State::Sending) {
    text(f, s.eu868 ? "868 MHz BAND" : "915 MHz BAND", 12, 68);
    text(f, s.radioPairing == State::Sending ? "Sending key" : "Searching...", 12, 84, 2);
    text(f, s.radioPairing == State::Sending ? "Waiting for confirmation" :
            tx ? "Start LoRa pairing on RX" : "Start LoRa pairing on TX", 12, 124);
    footer(f, "CUES PAUSED", "B1 CANCEL");
  } else {
    bool saved = s.radioPairing == State::Saved;
    text(f, saved ? "Paired" : s.radioPairing == State::Unconfirmed ? "Check RX" : "Pairing failed",
         12, 84, 2);
    const char *match = s.longRange ? "Set TX to Long range" : "Set TX to Balanced";
    text(f, !saved ? "Check devices and retry" : s.presetMismatch ? match : "Group key saved", 12, 124);
    footer(f, "CUES PAUSED", "EITHER BUTTON: HOME");
  }
}
void renderCloudPairing(Frame &f, const Snapshot &s, bool manual) {
  if (s.cloudCode[0] && s.cloudEnabled) {
    title(f, "Link account");
    text(f, s.cloudCode, 28, 83, 3, 150);
    text(f, "OPEN COMPANION", 12, 123);
    text(f, "CLOUD: CUE REMOTE > PAIR", 12, 143);
    footer(f, "CODE EXPIRES IN 10 MIN", manual ? "B2 BACK / BOTH HOME" : "BOTH: MENU");
    return;
  }
  title(f, "Cloud pairing");
  if (!s.cloudEnabled) {
    text(f, "CLOUD ACTION OFF", 12, 83);
    text(f, "ENABLE IN COMPANION", 12, 110);
  } else if (s.cloudLinked) {
    text(f, "ACCOUNT LINKED", 12, 83, 2);
    text(f, "MANAGE IN COMPANION", 12, 110);
  } else if (!s.wifiConnected) {
    text(f, "WI-FI DISCONNECTED", 12, 83);
    text(f, "CONNECT TO WI-FI", 12, 110);
  } else {
    text(f, "WAITING FOR CODE", 12, 83);
    text(f, "CONNECTING TO CLOUD", 12, 110);
  }
  const bool retry = s.cloudEnabled && s.wifiConnected && !s.cloudLinked;
  footer(f, retry ? "B1 RETRY CONNECTION" : "CUES PAUSED", "B2 BACK / BOTH HOME");
}
} // namespace

void Controller::render(Frame &f) const {
  memset(f.pixels, 0, sizeof(f.pixels));
  statusBar(f, snapshot_);
  if (view_ == View::Updates) {
    renderFirmwareUpdate(f, snapshot_);
    return;
  }
  if (view_ == View::Menu && snapshot_.recoveryRequired) {
    title(f, "Recovery menu");
    row(f, "Factory reset", 0, selection_);
    row(f, "Back", 1, selection_);
    footer(f, "B1 MOVE  B2 SELECT", "BOTH HOME / CUES PAUSED");
    return;
  }
  if (view_ == View::Menu || view_ == View::Device) {
    title(f, "Menu");
    const char *txMenu[] = {"LoRa pairing", "Bluetooth pairing", "Cloud pairing", "Factory reset",
                            "Radio status", "Check for updates"};
    const char *rxMenu[] = {"LoRa pairing", "Bluetooth pairing", "Factory reset", "Check for updates", "Back"};
    const unsigned count = snapshot_.role == Role::Tx ? 6 : 5;
    for (unsigned i = 0; i < count; ++i) {
      row(f, snapshot_.role == Role::Tx ? txMenu[i] : rxMenu[i], i, selection_, true);
    }
    const char *light = snapshot_.backlightError ? "Backlight: failed"
                        : snapshot_.backlight    ? "Backlight: on"
                                                 : "Backlight: off";
    row(f, light, count, selection_, true);
    footer(f, "B1 MOVE  B2 SELECT", "BOTH: HOME / CUES PAUSED");
    return;
  }
  if (view_ == View::RadioPairing) {
    renderRadioPairing(f, snapshot_);
    return;
  }
  if (view_ == View::Receivers) {
    title(f, "Radio status");
    text(f, snapshot_.eu868 ? "BAND: 868 MHz" : "BAND: 915 MHz", 12, 68);
    text(f, snapshot_.longRange ? "PRESET: LONG RANGE" : "PRESET: BALANCED", 12, 85);
    text(f, snapshot_.needsRadioKey ? "LoRa unpaired" : "PAIR EACH TX ON THE RX", 12, 110);
    text(f, "USE THE SAME PRESET", 12, 125);
    footer(f, "ONE-WAY CLICKS", "B2 BACK / BOTH HOME");
    return;
  }
  if (view_ == View::ResetChoice || view_ == View::ResetArmed) {
    title(f, "Factory reset?");
    text(f, "WI-FI, BONDS, KEYS,", 12, 78);
    text(f, "PROFILES AND APP ACCESS", 12, 94);
    text(f, "FIRMWARE IS PRESERVED", 12, 114);
    text(f,
         view_ == View::ResetArmed ? "HOLD BOTH FOR 3 SECONDS"
         : selection_              ? "> ERASE SELECTED"
                                   : "> CANCEL SELECTED",
         12, 141);
    footer(f, view_ == View::ResetArmed ? "EARLY RELEASE CANCELS" : "B1 CHANGE  B2 SELECT",
           "CUES PAUSED");
    return;
  }
  if (snapshot_.recoveryRequired) {
    title(f, "Recovery");
    text(f, "SETTINGS NOT LOADED", 12, 78);
    text(f, "CLAIM / CONFIG BLOCKED", 12, 103);
    text(f, "PHYSICAL RESET REQUIRED", 12, 124);
    text(f, "CUES PAUSED", 12, 145, 2);
    footer(f, "FIRMWARE IS PRESERVED", "BOTH: RECOVERY MENU");
    return;
  }
  if (snapshot_.setup == Setup::RemoteEditing) {
    title(f, "Managed by TX");
    text(f, snapshot_.remote.name[0] ? snapshot_.remote.name : "CONTROLLER", 12, 78);
    text(f, snapshot_.remote.deviceId, 12, 96, 2);
    text(f, "REMOTE EDIT ACTIVE", 12, 124);
    text(f, "CUES PAUSED", 12, 145, 2);
    footer(f, "B1 / B2: LOCAL STATUS", "BOTH: LOCAL MENU");
    return;
  }
  bool remoteScreen = snapshot_.role == Role::Tx &&
                      (snapshot_.remote.state == RemoteState::Pending ||
                       ((snapshot_.setup != Setup::None || snapshot_.paused) &&
                        (snapshot_.remote.editing || snapshot_.remote.state != RemoteState::None)));
  if (remoteScreen) {
    renderRemoteSetup(f, snapshot_);
    return;
  }
  if (view_ == View::Setup || snapshot_.setup != Setup::None || snapshot_.paused) {
    title(f, snapshot_.setup == Setup::Claim     ? "Claim device"
             : snapshot_.setup == Setup::Pairing ? "Pair Bluetooth"
             : snapshot_.setup == Setup::Editing ? "Configuring"
                                                 : "USB setup");
    text(f, snapshot_.bluetoothName, 12, 78);
    text(f, snapshot_.setupLine1, 12, 101);
    unsigned codeLength = 0;
    while (codeLength < 32 && snapshot_.setupLine2[codeLength]) {
      ++codeLength;
    }
    text(f, snapshot_.setupLine2, 12, 119, codeLength > 0 && codeLength <= 9 ? 3 : 1);
    text(f, "CUES PAUSED", 12, 145, 2);
    footer(f, "EITHER BUTTON: EXIT", "NO OUTPUT WHILE EDITING");
    return;
  }
  if (snapshot_.role == Role::Tx && (view_ == View::CloudPairing ||
                                      (snapshot_.cloudEnabled && snapshot_.cloudCode[0]))) {
    renderCloudPairing(f, snapshot_, view_ == View::CloudPairing);
    return;
  }
  if (snapshot_.role == Role::Rx) {
    renderReceiverHome(f, snapshot_);
  } else {
    renderDeviceName(f, snapshot_.deviceName);
  }
}
} // namespace device_ui
