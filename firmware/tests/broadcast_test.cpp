#include "radio_broadcast.h"
#include "radio_counters.h"
#include <assert.h>
#include <stdio.h>
using namespace radio_broadcast;

static void multipleTransmitters() {
  counters.clear();
  Key a{{1}}, b{{2}}, manual{{3}};
  Keyring keys;
  assert(keys.put(1, a, false));
  Listener rx;
  rx.configure(keys, 1);
  uint32_t now = 0;
  auto receive = [&](uint64_t id, const Key &key, uint32_t seq, bool authentic = true) {
    Packet sent, decoded;
    sent.id = id;
    sent.boot = 1;
    sent.sequence = seq;
    sent.direction = id % 2 ? Next : Previous;
    uint8_t bytes[Size];
    assert(encode(sent, key, bytes));
    const auto *match = keys.authenticate(bytes, sizeof(bytes), decoded);
    assert(bool(match) == authentic);
    return match && rx.receive(decoded, -64, ++now, ReplayGuard{*match});
  };
  assert(!receive(1, a, 1) && receive(1, a, 2));
  assert(keys.put(2, b, false));
  rx.configure(keys, 2);
  assert(!receive(2, a, 3, false) && !receive(1, b, 3, false) && !receive(3, b, 1, false));
  assert(!receive(2, b, 1) && receive(2, b, 2));
  // Independent keys, identical sequence numbers and no button presses.
  assert(receive(1, a, 3) && receive(2, b, 3));
  assert(!receive(1, a, 3) && !receive(2, b, 3));
  assert(rx.displayId(1, now, 1) == 2);
  assert(receive(1, a, 4) && receive(2, b, 4));
  now += RecentMs / 2;
  assert(receive(2, b, 5));
  now += RecentMs / 2;
  assert(rx.displayId(2, now, -1) == 1);
  // The T-Beam shows one TX at a time. A silent first pairing must not hide a live second one.
  assert(rx.displayId(0, now, 0, true) == 2);
  assert(rx.displayId(1, now, 0, true) == 2);
  assert(rx.displayId(2, now, 1, true) == 2);
  assert(rx.displayId(2, now + RecentMs, 1, true) == 1);
  assert(!receive(1, a, 5) && receive(2, b, 6)); // Only the silent TX needs a new baseline.
  assert(receive(1, a, 6));
  assert(rx.displayId(2, now, 0, true) == 2);
  assert(rx.displayId(2, now, 1, true) == 1);
  rx = {};
  rx.configure(keys);
  assert(rx.visible(0, now) && rx.visible(1, now));
  assert(!receive(1, a, 6) && !receive(2, b, 6) && !rx.seen[0].used && !rx.seen[1].used);
  assert(!receive(1, a, 7) && !receive(2, b, 7));
  assert(receive(2, b, 8) && receive(1, a, 8));
  keys.shared = manual;
  rx.configure(keys);
  assert(!receive(1, manual, 9, false)); // Never fall back for a directly bound ID.
  assert(!receive(3, manual, 1) && receive(3, manual, 2));
  assert(receive(1, a, 9) && receive(2, b, 9));
  assert(keys.put(1, b, false) && keys.count == 2);
  rx.configure(keys, 1);
  assert(!receive(1, a, 10, false));
  assert(!receive(1, b, 10) && receive(2, b, 10) && receive(3, manual, 3));
  assert(receive(1, b, 11) && !receive(2, b, 10));
  // Fill every direct slot, then alternate cues from all eight without browsing.
  keys.shared = {};
  for (unsigned id = 3; id <= Capacity; ++id) {
    Key key{{uint8_t(id)}};
    assert(keys.put(id, key, false));
  }
  rx = {};
  rx.configure(keys);
  for (unsigned seq = 12; seq <= 15; ++seq) {
    for (unsigned id = 1; id <= Capacity; ++id) {
      assert(receive(id, keys.keyFor(id), seq) == (seq > 12));
      assert(!receive(id, keys.keyFor(id), seq));
    }
  }
  counters.clear();
}

int main() {
  multipleTransmitters();
  const Key key = Key::fromHex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
  assert(key.valid() && !Key::fromHex("bad").valid());
  Packet a;
  a.id = 1;
  a.boot = 7;
  a.sequence = 1;
  strcpy(a.name, "Stage A");
  uint8_t bytes[Size];
  assert(!encode(a, {}, bytes));
  assert(encode(a, key, bytes));
  // Independently computed with Python hmac.digest(key, body, "sha256")[:16].
  const uint8_t body[BodySize] = {'U', 'B', 2, 0, 1, 0,   0,   0,   0,   0,   7,   0,  0,
                                  0,   1,   0, 0, 0, 'S', 't', 'a', 'g', 'e', ' ', 'A'};
  const uint8_t tag[TagSize] = {0x8b, 0xaf, 0x05, 0x9e, 0x28, 0x03, 0x4e, 0xc0,
                                0x86, 0x93, 0x60, 0x4b, 0xf6, 0x36, 0x83, 0x76};
  assert(!memcmp(bytes, body, BodySize) && !memcmp(bytes + BodySize, tag, TagSize));
  Packet decoded;
  assert(decode(bytes, Size, key, decoded) && decoded.id == 1 && !strcmp(decoded.name, a.name));
  Key other = key;
  other.bytes[0]++;
  assert(!decode(bytes, Size, other, decoded) && !decode(bytes, Size, {}, decoded));
  assert(!decode(bytes, Size - 1, key, decoded) && !decode(bytes, 48, key, decoded));
  for (auto &b : bytes) {
    b ^= 1;
    assert(!decode(bytes, Size, key, decoded));
    b ^= 1;
  }

  ReplayGuard acceptCounter{key};
  Listener first, second;
  auto secondStore = counters;
  auto receiveBoth = [&](bool cue, uint32_t now) {
    assert(encode(a, key, bytes));
    for (auto *rx : {&first, &second}) {
      if (rx == &second) counters.swap(secondStore);
      assert(decode(bytes, Size, key, decoded));
      assert(rx->receive(decoded, -70, now, acceptCounter) == cue);
      if (rx == &second) counters.swap(secondStore);
    }
  };
  receiveBoth(false, 100);
  assert(first.displayId(0, 100) == 1 && second.displayId(0, 100) == 1);
  a.sequence = 2;
  a.direction = Next;
  receiveBoth(true, 101);
  receiveBoth(false, 102);
  assert(first.seen[0].at == 101);
  receiveBoth(false, RecentMs + 104);
  assert(!first.displayId(1, RecentMs + 105)); // Replay cannot revive an expired entry.
  first = {};
  a.sequence = 1;
  receiveBoth(false, RecentMs + 106);
  a.sequence = 2;
  receiveBoth(false, RecentMs + 107);
  assert(!first.seen[0].used);
  a.sequence++;
  receiveBoth(false, RecentMs + 108); // First new packet is a baseline.
  a.sequence++;
  receiveBoth(true, RecentMs + 109);
  ++a.boot;
  a.sequence = 1;
  receiveBoth(false, RecentMs + 110);
  --a.boot;
  a.sequence = UINT32_MAX;
  receiveBoth(false, RecentMs + 111); // A retired epoch cannot supersede a newer boot.
  ++a.boot;
  a.sequence = 2;
  receiveBoth(true, RecentMs + 112);

  Packet b = a;
  b.id = 2;
  assert(!first.receive(b, -80, RecentMs + 113, acceptCounter));
  assert(first.displayId(1, RecentMs + 114, 1) == 2);
  a.sequence++;
  assert(first.receive(a, -70, RecentMs + 115, acceptCounter));
  b.sequence++;
  assert(first.receive(b, -80, RecentMs + 116, acceptCounter));
  for (bool *failure : {&readError, &writeError, &commitError}) {
    *failure = true;
    b.sequence++;
    assert(!first.receive(b, -80, RecentMs + 117, acceptCounter));
    assert(first.seen[1].at == RecentMs + 116);
    assert(!reserveBoot());
    *failure = false;
  }
  assert(!first.receive(b, -80, RecentMs + 118, acceptCounter));
  // Key rotation isolates history. Reinstalling a prior key does not roll it back.
  assert(ReplayGuard{other}(b.id, 1));
  assert(!acceptCounter(b.id, 1));
  counters.clear();
  assert(reserveBoot() == 1 && reserveBoot() == 2);
  counters["boot"] = UINT32_MAX;
  assert(!reserveBoot());
  puts("Broadcast v2: HMAC vector, eight interleaved sources, two receivers, discovery, replay, reboot and NVS failures passed");
}
