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
size_t remoteOsc(const char *address, const char *id, const char *name, uint8_t *out, size_t capacity) {
  if (strcmp(address, "/clikka/next") && strcmp(address, "/clikka/previous")) {
    return 0;
  }
  size_t idLength = strlen(id), nameLength = strlen(name);
  if (idLength != 12 || !nameLength || nameLength > 24) {
    return 0;
  }
  size_t addressSize = (strlen(address) + 4) & ~size_t(3);
  size_t idSize = (idLength + 4) & ~size_t(3);
  size_t nameSize = (nameLength + 4) & ~size_t(3);
  size_t length = addressSize + 12 + idSize + nameSize;
  if (capacity < length) {
    return 0;
  }
  memset(out, 0, length);
  memcpy(out, address, strlen(address));
  memcpy(out + addressSize, ",iss", 4);
  out[addressSize + 11] = 1;
  memcpy(out + addressSize + 12, id, idLength);
  memcpy(out + addressSize + 12 + idSize, name, nameLength);
  return length;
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
size_t propresenter(bool next, const char *host, uint16_t port, uint8_t *out, size_t capacity) {
  size_t length = strlen(host);
  if (!length || length > 63 || !port) {
    return 0;
  }
  for (size_t i = 0; i < length; ++i) {
    char c = host[i];
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
          c == '.' || c == '-')) {
      return 0;
    }
  }
  int n = snprintf(reinterpret_cast<char *>(out), capacity,
                   "GET /v1/trigger/%s HTTP/1.1\r\nHost: %s:%u\r\nConnection: close\r\n\r\n",
                   next ? "next" : "previous", host, unsigned(port));
  return n > 0 && size_t(n) < capacity ? size_t(n) : 0;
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
