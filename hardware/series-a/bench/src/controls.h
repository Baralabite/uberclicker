#pragma once
#include <stdint.h>

// Retained in RAM through light sleep. Wakeup never synthesizes a key.
// A held key at initial power-on must first be released.
struct Controls {
  static constexpr uint32_t idleMs = 120000;
  uint32_t lastActivity = 0, changed = 0;
  int previous = -1;
  bool armed = false;

  int update(uint32_t now, int keys) {
    if (keys != previous) {
      previous = keys;
      changed = now;
    }
    if (now - changed < 25) return 0;
    if (!keys) {
      armed = true;
      return 0;
    }
    if (!armed) return 0;
    armed = false;
    return keys == 1 || keys == 2 ? keys : 0;
  }

  bool idle(uint32_t now, bool motion, bool vbus) {
    if (previous || !armed || motion || vbus) lastActivity = now;
    return now - lastActivity >= idleMs;
  }
};
