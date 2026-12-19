#pragma once
#include "output_codec.h"
#include <ArduinoJson.h>

namespace serial_cue {
inline size_t encode(const radio_broadcast::Packet &packet, uint32_t issuedAt, char (&line)[384]) {
  char key[31];
  if (!output_codec::pressKey(packet, key)) return 0;
  char id[13] = {};
  memcpy(id, key, 12);
  JsonDocument cue;
  cue["v"] = 1;
  cue["type"] = "click";
  cue["ms"] = issuedAt;
  cue["button"] = packet.direction == radio_broadcast::Next ? "next" : "previous";
  cue["transmitterId"] = id;
  cue["transmitterName"] = packet.name;
  cue["idempotencyKey"] = key;
  if (cue.overflowed() || measureJson(cue) + 5 > sizeof(line)) return 0;
  memcpy(line, "CUE:", 4);
  size_t n = 4 + serializeJson(cue, line + 4, sizeof(line) - 5);
  line[n++] = '\n';
  return n;
}
} // namespace serial_cue
