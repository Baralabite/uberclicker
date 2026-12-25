#pragma once
#include "radio_protocol.h"
#include <stdint.h>
#include <stddef.h>
#include <string.h>
namespace radio_broadcast {
constexpr uint8_t ProtocolVersion = 2;
constexpr size_t BodySize = 42, TagSize = 16, Size = BodySize + TagSize;
struct Key {
  uint8_t bytes[32] = {};
  bool valid() const {
    uint8_t any = 0;
    for (auto b : bytes) {
      any |= b;
    }
    return any != 0;
  }
  void toHex(char (&out)[65]) const {
    const char *digits = "0123456789abcdef";
    for (unsigned i = 0; i < sizeof(bytes); ++i) {
      out[2 * i] = digits[bytes[i] >> 4];
      out[2 * i + 1] = digits[bytes[i] & 15];
    }
    out[64] = 0;
  }
  static Key fromHex(const char *hex) {
    Key key;
    if (!hex || strlen(hex) != 64) {
      return {};
    }
    for (unsigned i = 0; i < 64; ++i) {
      char c = hex[i];
      if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) {
        return {};
      }
      key.bytes[i / 2] = (key.bytes[i / 2] << 4) | (c <= '9' ? c - '0' : c - 'a' + 10);
    }
    return key;
  }
};
constexpr uint32_t RecentMs = 45000;
enum Direction : uint8_t { Beacon = 0, Previous = 1, Next = 2 };

struct Packet {
  uint64_t id = 0;
  uint32_t boot = 0, sequence = 0;
  uint8_t direction = Beacon;
  char name[25] = {};
};
// Wire layout: UB, version, direction, 48-bit ID, boot ID, sequence, 24-byte name, then HMAC.
// Multibyte fields are little-endian. The entire frame is always 58 bytes.
inline bool encode(const Packet &packet, const Key &key, uint8_t (&bytes)[Size]) {
  if (!key.valid() || !packet.id || packet.id >> 48 || !packet.boot || !packet.sequence ||
      packet.direction > Next) {
    return false;
  }
  bytes[0] = 'U';
  bytes[1] = 'B';
  bytes[2] = ProtocolVersion;
  bytes[3] = packet.direction;
  for (unsigned i = 0; i < 6; ++i) {
    bytes[4 + i] = packet.id >> (i * 8);
  }
  for (unsigned i = 0; i < 4; ++i) {
    bytes[10 + i] = packet.boot >> (i * 8);
    bytes[14 + i] = packet.sequence >> (i * 8);
  }
  memcpy(bytes + 18, packet.name, 24);
  uint8_t digest[32];
  if (!radio_protocol::mac(key.bytes, bytes, BodySize, digest)) {
    return false;
  }
  memcpy(bytes + BodySize, digest, TagSize);
  return true;
}
inline uint64_t senderId(const uint8_t *bytes) {
  uint64_t id = 0;
  for (unsigned i = 0; i < 6; ++i) {
    id |= uint64_t(bytes[4 + i]) << (i * 8);
  }
  return id;
}
inline bool decode(const uint8_t *bytes, size_t length, const Key &key, Packet &packet) {
  if (length != Size || bytes[0] != 'U' || bytes[1] != 'B' || bytes[2] != ProtocolVersion ||
      bytes[3] > Next) {
    return false;
  }
  uint8_t digest[32];
  if (!key.valid() || !radio_protocol::mac(key.bytes, bytes, BodySize, digest)) {
    return false;
  }
  volatile uint8_t diff = 0;
  for (size_t i = 0; i < TagSize; ++i) {
    diff = diff | (digest[i] ^ bytes[BodySize + i]);
  }
  if (diff != 0) {
    return false;
  }
  packet = Packet{};
  packet.direction = bytes[3];
  packet.id = senderId(bytes);
  for (unsigned i = 0; i < 4; ++i) {
    packet.boot |= uint32_t(bytes[10 + i]) << (i * 8);
    packet.sequence |= uint32_t(bytes[14 + i]) << (i * 8);
  }
  memcpy(packet.name, bytes + 18, 24);
  return packet.id && packet.boot && packet.sequence;
}
constexpr unsigned Capacity = 8;
struct Transmitter {
  uint64_t id = 0;
  Key key;
  bool longRange = false;
};
struct Keyring {
  Key shared; // TX broadcast key, or a USB/legacy RX group.
  Transmitter entries[Capacity];
  unsigned count = 0;

  const Transmitter *find(uint64_t id) const {
    for (unsigned i = 0; i < count; ++i) {
      if (entries[i].id == id) {
        return &entries[i];
      }
    }
    return nullptr;
  }
  bool full() const { return count + unsigned(shared.valid()) >= Capacity; }
  bool put(uint64_t id, const Key &key, bool longRange) {
    if (!id || id >> 48 || !key.valid()) {
      return false;
    }
    for (unsigned i = 0; i < count; ++i) {
      if (entries[i].id == id) {
        entries[i] = {id, key, longRange};
        return true;
      }
    }
    if (full()) {
      return false;
    }
    entries[count++] = {id, key, longRange};
    return true;
  }
  const Key &keyFor(uint64_t id) const {
    const auto *tx = find(id);
    return tx ? tx->key : shared;
  }
  // The unverified ID only selects a candidate. Never try another key after
  // a bad tag, even when the RX also has a manually provisioned group.
  const Key *authenticate(const uint8_t *bytes, size_t size, Packet &packet) const {
    if (size != Size) {
      return nullptr;
    }
    const Key &key = keyFor(senderId(bytes));
    return decode(bytes, size, key, packet) ? &key : nullptr;
  }
};
struct Seen {
  Packet packet;
  uint32_t at = 0;
  int16_t rssi = 0;
  bool used = false;
};
struct Listener {
  Seen seen[Capacity];
  unsigned saved = 0;
  void configure(const Keyring &keys, uint64_t paired = 0) {
    // Pin direct IDs. Preserve existing baselines except for the newly paired ID.
    Listener next;
    next.saved = keys.count;
    for (unsigned i = 0; i < keys.count; ++i) {
      next.seen[i].packet.id = keys.entries[i].id;
    }
    unsigned nextShared = keys.count;
    for (const auto &old : seen) {
      const auto id = old.packet.id;
      if (!id || id == paired) {
        continue;
      }
      if (const auto *tx = keys.find(id)) {
        next.seen[tx - keys.entries] = old;
      } else if (keys.shared.valid() && nextShared < Capacity) {
        next.seen[nextShared++] = old;
      }
    }
    *this = next;
  }
  bool visible(unsigned i, uint32_t now) const {
    return i < saved || recent(seen[i], now);
  }
  bool recent(const Seen &s, uint32_t now) const {
    return s.used && uint32_t(now - s.at) < RecentMs;
  }
  // First packet establishes a baseline; never replay a cue on discovery/reboot.
  template <typename Advance>
  bool receive(const Packet &packet, int16_t rssi, uint32_t now, Advance advance) {
    Seen *slot = nullptr;
    for (auto &s : seen) {
      if (s.packet.id == packet.id) {
        slot = &s;
        break;
      }
    }
    if (!slot) {
      for (unsigned i = saved; i < Capacity; ++i) {
        auto &s = seen[i];
        if (!recent(s, now)) {
          slot = &s;
          break;
        }
      }
    }
    if (!slot) {
      return false;
    }
    bool established = slot->used && recent(*slot, now) && slot->packet.boot == packet.boot;
    // Commit every sender independently, including baselines and beacons.
    // The durable watermark outlives roster expiry, slot reuse and receiver reboot.
    const uint64_t counter = (uint64_t(packet.boot) << 32) | packet.sequence;
    if (!advance(packet.id, counter)) {
      return false;
    }
    *slot = {packet, now, rssi, true};
    return established && packet.direction != Beacon;
  }
  // Browsing the signal display has no effect on reception or replay state.
  uint64_t displayId(uint64_t current, uint32_t now, int step = 0, bool preferRecent = false) const {
    // A single-line display should only browse saved, silent senders when none are live.
    bool liveOnly = false;
    if (preferRecent) {
      for (const auto &sender : seen) {
        if (recent(sender, now)) {
          liveOnly = true;
          break;
        }
      }
    }
    uint64_t ids[Capacity];
    unsigned count = 0, position = Capacity;
    for (unsigned i = 0; i < Capacity; ++i) {
      if (liveOnly ? recent(seen[i], now) : visible(i, now)) {
        if (seen[i].packet.id == current) {
          position = count;
        }
        ids[count++] = seen[i].packet.id;
      }
    }
    if (!count) {
      return 0;
    }
    if (position == Capacity) {
      return ids[step < 0 ? count - 1 : 0];
    }
    if (step < 0) {
      position = (position + count - 1) % count;
    } else if (step > 0) {
      position = (position + 1) % count;
    }
    return ids[position];
  }
};
} // namespace radio_broadcast
