#pragma once
#include <cstdint>
#include <map>
#include <string>
using nvs_handle_t = int;
constexpr int ESP_OK = 0, ESP_ERR_NVS_NOT_FOUND = 1, NVS_READWRITE = 2;
inline std::map<std::string, uint64_t> counters;
inline bool readError = false, writeError = false, commitError = false;
inline int nvs_open(const char *, int, nvs_handle_t *handle) {
  *handle = 1;
  return ESP_OK;
}
inline void nvs_close(nvs_handle_t) {}
inline int nvs_get_u64(nvs_handle_t, const char *name, uint64_t *out) {
  if (readError) return -1;
  if (!counters.count(name)) return ESP_ERR_NVS_NOT_FOUND;
  *out = counters.at(name);
  return ESP_OK;
}
inline int nvs_set_u64(nvs_handle_t, const char *name, uint64_t value) {
  if (writeError) return -1;
  counters[name] = value;
  return ESP_OK;
}
inline int nvs_commit(nvs_handle_t) { return commitError ? -1 : ESP_OK; }
