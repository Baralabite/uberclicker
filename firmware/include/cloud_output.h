#pragma once
#include <Arduino.h>
#include "action_sequence.h"
#include "radio_broadcast.h"
namespace cloud_output {
bool begin();
void configure(const String &room, const String &token, bool enabled,
               const String &name = "M5 clicker");
void pause(bool paused);
void setBatteryPercent(int8_t percent);
outputs::Result submit(const radio_broadcast::Packet &packet, uint32_t issuedAt, outputs::Ticket ticket);
bool takeResult(outputs::Completion &result);
bool connected();
bool linked();
void pairingCode(char *code, size_t size);
bool forgetAccount();
} // namespace cloud_output
