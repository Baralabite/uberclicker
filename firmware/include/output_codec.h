#pragma once
#include <stdint.h>
#include <stddef.h>
#include "radio_broadcast.h"
namespace output_codec {
// 12:8:8 lowercase hex digits. USB and Cloud share this exact representation.
bool pressKey(const radio_broadcast::Packet &packet, char (&key)[31]);
// The WebSocket sequence is independent of the per-press LoRa identity.
size_t cloudClick(const radio_broadcast::Packet &packet, uint32_t seq, int64_t sentAt,
                  char *out, size_t capacity);
// One OSC int32 argument, big endian, padded strings. Returns 0 on invalid input.
size_t osc(const char *address, int32_t value, uint8_t *out, size_t capacity);
// Identified Clikka cues use the reserved addresses, an int32 of 1 and two OSC strings.
size_t remoteOsc(const char *address, const char *id, const char *name, uint8_t *out, size_t capacity);
// Raw payload UTF-8; TCP appends exactly one LF and rejects embedded CR/LF.
size_t raw(const char *payload, bool tcp, uint8_t *out, size_t capacity);
// HTTP request for a single ProPresenter Previous/Next cue on its local API.
size_t propresenter(bool next, const char *host, uint16_t port, uint8_t *out, size_t capacity);
enum MidiType : uint8_t { Note, ControlChange, ProgramChange };

// MIDI channel is 1..16. Program number is the program, value is ignored.
size_t midi(uint8_t type, uint8_t channel, uint8_t number, uint8_t value, bool release,
            uint8_t *out);
} // namespace output_codec
