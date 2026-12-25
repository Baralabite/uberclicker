#pragma once
#include "action_sequence.h"
#include "radio_broadcast.h"

namespace lan_output {
void configure(bool enabled, uint64_t id, const char *name);
void poll();
outputs::Result submit(const radio_broadcast::Packet &packet);
}
