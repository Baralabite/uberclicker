#pragma once
#include "radio_broadcast.h"

namespace radio_pairing {
constexpr uint32_t WindowMs = 120000;
constexpr size_t MaxSize = 61;
enum class State : uint8_t { Off, Searching, Compare, Waiting, Sending, Saved, Failed, Unconfirmed };

struct Group {
  radio_broadcast::Key key;
  uint64_t floor = 0;
  bool longRange = false;
};
// TX supplies its persisted group and a freshly reserved counter floor.
// RX must durably install both before returning true.
using Commit = bool (*)(bool tx, uint64_t peer, Group &group);
struct Frame {
  uint8_t bytes[MaxSize] = {};
  size_t size = 0;
};

class Session {
public:
  void start(bool tx, uint64_t self, uint32_t now, Commit commit);
  void close();
  void fail();
  void confirm(uint32_t now);
  void receive(const uint8_t *data, size_t size, uint32_t now);
  bool poll(uint32_t now, Frame &out);
  State state() const { return state_; }
  State displayState(uint32_t now) const {
    return state_ == State::Compare && uint32_t(now - compareAt_) < 3000 ? State::Searching : state_;
  }
  bool active() const { return state_ != State::Off; }
  uint64_t transmitterId() const { return radio_protocol::read64(transcript_ + 4); }
  uint32_t code() const { return code_; }

private:
  void queue(uint8_t kind, const uint8_t *data, size_t size, uint32_t now);
  void expire(uint32_t now);
  bool derive(uint32_t now);
  void share(uint32_t now);
  State state_ = State::Off;
  Commit commit_ = nullptr;
  bool tx_ = false, joined_ = false, approved_ = false;
  uint32_t started_ = 0, due_ = 0, compareAt_ = 0, code_ = 0;
  // Transcript: domain, TX ID + ephemeral public key, RX ID + ephemeral public key.
  uint8_t transcript_[84] = {}, secret_[32] = {}, commitment_[32] = {};
  uint8_t wrap_[32] = {}, approval_[16] = {}, receipt_[16] = {};
  Frame pending_, transfer_;
};
} // namespace radio_pairing
