#pragma once
#include "radio_broadcast.h"
#include <nvs.h>
#include <stdint.h>
#include <stdio.h>

namespace radio_broadcast {
// One native NVS integer per group and transmitter. Never erase a watermark on roster
// eviction, key replacement or settings changes. Only a missing entry is new.
inline bool advanceCounter(const char *name, uint64_t &value, bool increment) {
  nvs_handle_t handle;
  if (nvs_open("uc-radio-v2", NVS_READWRITE, &handle) != ESP_OK) {
    return false;
  }
  uint64_t previous = 0;
  auto result = nvs_get_u64(handle, name, &previous);
  bool ok = result == ESP_OK || result == ESP_ERR_NVS_NOT_FOUND;
  if (increment) {
    ok = ok && previous < UINT32_MAX;
    value = previous + 1;
  }
  ok = ok && value > previous && nvs_set_u64(handle, name, value) == ESP_OK &&
       nvs_commit(handle) == ESP_OK;
  nvs_close(handle);
  return ok;
}
inline uint32_t reserveBoot() {
  uint64_t next = 0;
  return advanceCounter("boot", next, true) ? uint32_t(next) : 0;
}
struct ReplayGuard {
  const Key &key;
  bool operator()(uint64_t id, uint64_t value) const {
    // NVS limits key names to 15 characters. A fresh group has its own history,
    // including when a transmitter was completely erased and provisioned again.
    const auto identity = radio_protocol::wireIdentity(key.bytes, id);
    if (!identity) {
      return false;
    }
    char name[16];
    snprintf(name, sizeof(name), "%015llx", (unsigned long long)(identity >> 4));
    return advanceCounter(name, value, false);
  }
};
} // namespace radio_broadcast
