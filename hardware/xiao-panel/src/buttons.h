#pragma once
#include <stdint.h>
struct Buttons {
  uint8_t last = 255;
  uint32_t since = 0;
  bool armed = false;
  // Require all open for 20 ms to rearm, including at boot.
  uint8_t poll(uint32_t now, uint8_t mask) {
    if (mask != last) {
      last = mask;
      since = now;
    }
    if (now - since < 20) return 0;
    if (!mask) armed = true;
    if (!armed || !mask) return 0;
    armed = false;
    return mask == 1 || mask == 2 ? mask : 0;
  }
};
