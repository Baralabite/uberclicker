#include "output_codec.h"
#include <stdio.h>
#include <string.h>
namespace output_codec {
bool pressKey(const radio_broadcast::Packet &packet, char (&key)[31]) {
  if (!packet.id || packet.id > 0xffffffffffffULL || !packet.boot || !packet.sequence ||
      (packet.direction != radio_broadcast::Next && packet.direction != radio_broadcast::Previous)) {
    return false;
  }
  return snprintf(key, sizeof(key), "%012llx:%08lx:%08lx", (unsigned long long)packet.id,
                  (unsigned long)packet.boot, (unsigned long)packet.sequence) == 30;
}
size_t cloudClick(const radio_broadcast::Packet &packet, uint32_t seq, int64_t sentAt,
                  char *out, size_t capacity) {
  char key[31];
  if (!pressKey(packet, key)) return 0;
  const int n = snprintf(
      out, capacity,
      "{\"v\":1,\"type\":\"click\",\"seq\":%lu,\"button\":\"%s\",\"sentAt\":%lld,"
      "\"transmitterId\":\"%.12s\",\"idempotencyKey\":\"%s\"}",
      (unsigned long)seq, packet.direction == radio_broadcast::Next ? "next" : "previous",
      (long long)sentAt, key, key);
  return n > 0 && size_t(n) < capacity ? size_t(n) : 0;
}
size_t osc(const char *address, int32_t value, uint8_t *out, size_t capacity) {
  size_t n = strlen(address);
  if (!n || n > 64 || address[0] != '/') {
    return 0;
  }
  for (size_t i = 1; i < n; ++i) {
    if (!((address[i] >= 'a' && address[i] <= 'z') || (address[i] >= 'A' && address[i] <= 'Z') ||
          (address[i] >= '0' && address[i] <= '9') || address[i] == '/' || address[i] == '_' ||
          address[i] == '-')) {
      return 0;
    }
  }
  size_t padded = (n + 4) & ~size_t(3), length = padded + 8;
  if (capacity < length) {
    return 0;
  }
  memset(out, 0, length);
  memcpy(out, address, n);
  out[padded] = ',';
  out[padded + 1] = 'i';
  uint32_t v = uint32_t(value);
  for (unsigned i = 0; i < 4; ++i) {
    out[padded + 4 + i] = v >> (24 - i * 8);
  }
  return length;
}
static size_t keyedOsc(const char *address, const radio_broadcast::Packet &packet, bool includeIdentity,
                       uint8_t *out, size_t capacity) {
  char key[31];
  if (!pressKey(packet, key)) return 0;
  const size_t nameLength = strnlen(packet.name, sizeof(packet.name));
  const bool identified = includeIdentity && nameLength && nameLength < sizeof(packet.name);
  const size_t addressLength = strlen(address);
  const size_t padded = (addressLength + 4) & ~size_t(3);
  const size_t keyOffset = padded + (identified ? 8 : 4);
  const size_t length = keyOffset + 32 + (identified ? 16 + ((nameLength + 4) & ~size_t(3)) : 0);
  if (capacity < length) return 0;
  memset(out, 0, length);
  memcpy(out, address, addressLength);
  memcpy(out + keyOffset, key, sizeof(key));
  if (identified) {
    memcpy(out + padded, ",sss", 4);
    memcpy(out + keyOffset + 32, key, 12);
    memcpy(out + keyOffset + 48, packet.name, nameLength);
  } else {
    memcpy(out + padded, ",s", 2);
  }
  return length;
}
size_t cueOsc(const char *address, int32_t value, const radio_broadcast::Packet &packet, uint8_t *out, size_t capacity) {
  if (!strcmp(address, "/clikka/next/key") || !strcmp(address, "/clikka/previous/key")) {
    return keyedOsc(address, packet, false, out, capacity);
  }
  if (value == 1 && !strcmp(address, "/clikka/next")) {
    return keyedOsc("/clikka/next/key", packet, true, out, capacity);
  }
  if (value == 1 && !strcmp(address, "/clikka/previous")) {
    return keyedOsc("/clikka/previous/key", packet, true, out, capacity);
  }
  return osc(address, value, out, capacity);
}
size_t raw(const char *payload, bool tcp, uint8_t *out, size_t capacity) {
  size_t n = strlen(payload);
  if (!n || n > 128 || capacity < n + size_t(tcp)) {
    return 0;
  }
  if (tcp && (strchr(payload, '\r') || strchr(payload, '\n'))) {
    return 0;
  }
  memcpy(out, payload, n);
  if (tcp) {
    out[n++] = '\n';
  }
  return n;
}
size_t midi(uint8_t type, uint8_t channel, uint8_t number, uint8_t value, bool release,
            uint8_t *out) {
  if (!channel || channel > 16 || number > 127 || value > 127) {
    return 0;
  }
  if (release && type != Note) {
    return 0;
  }
  uint8_t status;
  switch (type) {
  case Note:
    status = release ? 0x80 : 0x90;
    break;
  case ControlChange:
    status = 0xb0;
    break;
  case ProgramChange:
    status = 0xc0;
    break;
  default:
    return 0;
  }
  out[0] = status | (channel - 1);
  out[1] = number;
  if (type == ProgramChange) {
    return 2;
  }
  out[2] = release ? 0 : value;
  return 3;
}
} // namespace output_codec
