#pragma once
#include <stdint.h>

namespace radio_channel {
struct Channel {
  bool eu868;
  uint8_t spreadingFactor;

  // The hardware band labels are not the channel centres.
  float frequencyMHz() const { return eu868 ? 869.525f : 917.0f; }
  bool operator!=(const Channel &other) const {
    return eu868 != other.eu868 || spreadingFactor != other.spreadingFactor;
  }
  uint32_t beaconIntervalMs(uint64_t id) const {
    // Leave airtime for clicks at SF12 and stay inside the 45 s link timeout.
    return (eu868 && spreadingFactor == 12 ? 38000 : 10000) + id % 2000;
  }
};

// EU868 uses the 869.4–869.65 MHz sub-band. Count every frame, including
// discovery and pairing, against 10% of an hour. Keep the current minute
// plus 60 whole minutes so a partially elapsed minute never expires early.
// This is a per-boot limit. Retuning the radio does not replenish the budget.
class Airtime {
public:
  bool reserve(uint64_t uptimeMs, uint32_t durationMs) {
    const uint32_t minute = uptimeMs / 60000;
    if (minute - lastMinute >= Slots) {
      for (auto &bucket : buckets) bucket = 0;
      used = 0;
      lastMinute = minute;
    }
    while (lastMinute < minute) {
      auto &expired = buckets[++lastMinute % Slots];
      used -= expired;
      expired = 0;
    }
    if (durationMs > LimitMs - used) return false;
    buckets[minute % Slots] += durationMs;
    used += durationMs;
    return true;
  }

private:
  static constexpr uint32_t Slots = 61, LimitMs = 360000;
  uint32_t buckets[Slots] = {};
  uint32_t lastMinute = 0, used = 0;
};
} // namespace radio_channel
