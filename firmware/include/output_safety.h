#pragma once
#include <stdint.h>
namespace output_safety {
constexpr uint32_t ClickTimeoutMs = 150;
constexpr uint32_t LocalTimeoutMs = 100;
constexpr uint32_t SocketTimeoutMs = 80;
// Unsigned subtraction remains correct through millis() rollover.
inline bool current(bool paused, uint32_t issuedGeneration, uint32_t generation, uint32_t issuedAt,
                    uint32_t now, uint32_t budget = ClickTimeoutMs) {
  return !paused && issuedGeneration == generation && uint32_t(now - issuedAt) < budget;
}
enum class BluetoothStatus : uint8_t { Disabled, Waiting, Connecting, Ready, Failed };

class BluetoothDeadline {
  uint32_t lastReadyAt = 0;

public:
  void reset(uint32_t now) { lastReadyAt = now; }
  bool expired(uint32_t now, bool ready, bool pairing) {
    if (ready || pairing) {
      reset(now);
    }
    return uint32_t(now - lastReadyAt) >= 10000;
  }
};

// A release must succeed before another press. On reconnect, only releases run.
struct Release {
  bool keyboard = true, midi = true, note = false;
  uint8_t channel = 1, number = 0;
  void reconnect() {
    keyboard = true;
    midi = true;
    note = false;
  }
  void pause() {
    keyboard = true;
    midi = true;
  }
  bool canKey() const { return !keyboard; }
  bool canMidi() const { return !midi && !note; }
};
} // namespace output_safety
