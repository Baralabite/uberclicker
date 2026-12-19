#include "radio_pairing.h"
#include <cassert>
#include <cstdio>

using namespace radio_pairing;

static unsigned issued, installed;
static bool storageOk = true;
static Group group;
static bool commit(bool tx, uint64_t peer, Group &g) {
  assert(peer == (tx ? 2 : 1));
  if (tx) {
    ++issued;
    g = group;
  } else {
    assert(g.floor == group.floor && g.longRange == group.longRange);
    assert(!memcmp(g.key.bytes, group.key.bytes, 32));
    if (!storageOk) {
      return false;
    }
    ++installed;
  }
  return true;
}

struct Pair {
  Session tx, rx;
  uint32_t now;
  explicit Pair(uint32_t start = 0, uint64_t txId = 1, Commit save = commit) : now(start) {
    tx.start(true, txId, now, save);
    rx.start(false, 2, now, save);
    assert(tx.state() == State::Searching && rx.state() == State::Searching);
  }
  Frame send(Session &from, Session &to, bool drop = false) {
    Frame f;
    now += 200;
    assert(from.poll(now, f));
    if (!drop) {
      to.receive(f.bytes, f.size, now);
    }
    return f;
  }
  void compare() {
    send(tx, rx);
    send(rx, tx);
    Frame reveal = send(tx, rx, true);
    reveal.bytes[12] ^= 1;
    rx.receive(reveal.bytes, reveal.size, now);
    assert(rx.state() == State::Searching);
    now += 1800;
    send(tx, rx);
    assert(tx.state() == State::Compare && rx.state() == State::Compare);
    assert(tx.code() == rx.code() && tx.code() < 1000000);
    tx.confirm(now);
    rx.confirm(now);
    assert(tx.state() == State::Compare && rx.state() == State::Compare);
    now += 3500;
  }
};

static radio_broadcast::Keyring receiver;
static bool enroll(bool tx, uint64_t peer, Group &g) {
  if (tx) {
    g = group;
    return true;
  }
  return receiver.put(peer, g.key, g.longRange);
}

static void pairTransmitter(uint64_t id, uint8_t keyByte, bool longRange) {
  group.key.bytes[0] = keyByte;
  group.longRange = longRange;
  Pair pair(0, id, enroll);
  pair.compare();
  assert(pair.rx.transmitterId() == id);
  pair.tx.confirm(pair.now);
  pair.rx.confirm(pair.now);
  pair.send(pair.rx, pair.tx);
  pair.send(pair.tx, pair.rx);
  pair.send(pair.rx, pair.tx);
  assert(pair.tx.state() == State::Saved && pair.rx.state() == State::Saved);
}

int main() {
  for (unsigned i = 0; i < 32; ++i) {
    group.key.bytes[i] = i + 1;
  }
  group.longRange = true;
  group.floor = uint64_t(17) << 32;
  Pair first(UINT32_MAX - 300);
  first.compare();
  first.rx.confirm(first.now);
  Frame approval = first.send(first.rx, first.tx);
  assert(issued == 0 && installed == 0);
  first.tx.confirm(first.now);
  assert(issued == 1 && installed == 0);
  Frame transfer = first.send(first.tx, first.rx, true);
  for (size_t i = 0; i + 32 <= transfer.size; ++i) {
    assert(memcmp(transfer.bytes + i, group.key.bytes, 32));
  }
  for (size_t i = 0; i < transfer.size; ++i) {
    auto changed = transfer;
    changed.bytes[i] ^= 1;
    first.rx.receive(changed.bytes, changed.size, first.now);
    first.rx.receive(transfer.bytes, i, first.now);
    assert(!installed && first.rx.state() == State::Waiting);
  }
  first.now += 1800;
  Frame retry = first.send(first.tx, first.rx);
  assert(retry.size == transfer.size && !memcmp(retry.bytes, transfer.bytes, retry.size));
  assert(first.rx.state() == State::Saved && installed == 1);
  Frame ack = first.send(first.rx, first.tx, true);
  first.now += 1800;
  first.send(first.tx, first.rx);
  first.send(first.rx, first.tx);
  assert(first.tx.state() == State::Saved && installed == 1 && issued == 1);

  Pair other;
  other.compare();
  other.tx.confirm(other.now);
  other.tx.receive(approval.bytes, approval.size, other.now);
  assert(other.tx.state() == State::Waiting && issued == 1);
  other.rx.confirm(other.now);
  other.rx.receive(transfer.bytes, transfer.size, other.now);
  assert(other.rx.state() == State::Waiting && installed == 1);
  other.send(other.rx, other.tx, true); // Approval lost, request again with Reveal.
  other.send(other.tx, other.rx);
  other.send(other.rx, other.tx);
  other.tx.receive(ack.bytes, ack.size, other.now);
  assert(other.tx.state() == State::Sending);
  other.send(other.tx, other.rx);
  other.send(other.rx, other.tx);
  assert(issued == 2 && installed == 2 && other.tx.state() == State::Saved);

  Pair failed;
  failed.compare();
  failed.tx.confirm(failed.now);
  failed.rx.confirm(failed.now);
  failed.send(failed.rx, failed.tx);
  storageOk = false;
  failed.send(failed.tx, failed.rx);
  Frame f;
  assert(failed.rx.state() == State::Failed && !failed.rx.poll(failed.now + 500, f));
  assert(!failed.tx.poll(WindowMs, f) && failed.tx.state() == State::Unconfirmed);
  assert(installed == 2);

  Pair cancelled;
  cancelled.compare();
  cancelled.rx.close();
  cancelled.tx.confirm(WindowMs);
  cancelled.rx.receive(transfer.bytes, transfer.size, WindowMs);
  assert(!cancelled.rx.active() && cancelled.tx.state() == State::Failed);
  assert(!cancelled.tx.poll(WindowMs + 1, f) && issued == 3 && installed == 2);
  pairTransmitter(11, 51, false);
  pairTransmitter(12, 52, true);
  assert(receiver.count == 2 && receiver.keyFor(11).bytes[0] == 51 && !receiver.find(11)->longRange);
  pairTransmitter(11, 53, true);
  assert(receiver.count == 2 && receiver.keyFor(11).bytes[0] == 53 && receiver.find(11)->longRange);
  assert(receiver.keyFor(12).bytes[0] == 52 && receiver.find(12)->longRange);
  puts("LoRa pairing: multiple transmitters, numeric comparison, mutual consent, sealed transfer, retry, replay, storage failure, timeout and cancel passed");
}
