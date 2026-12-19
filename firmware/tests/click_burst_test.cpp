#include "action_sequence.h"
#include "device_ui.h"
#include <cassert>
#include <cstdio>

using outputs::Result;

// Feed the button handler one sample per simulated millisecond. A held key
// never releases, and TCP and Cloud never return a completion.
static void burst(unsigned interval) {
  JsonDocument profile;
  auto list = profile.to<JsonArray>();
  for (auto type : {"cloud", "tcp", "ble_keyboard", "lora", "udp"}) {
    auto action = list.add<JsonObject>();
    action["enabled"] = true;
    action["type"] = type;
  }
  device_ui::Controller buttons;
  outputs::ActionSequence sequence;
  unsigned clicks = 0, radio = 0, udp = 0;
  for (unsigned i = 0; i < interval * 1000; ++i) {
    const uint32_t now = UINT32_MAX - 500 + i;
    const bool pressed = i % interval >= 5 && i % interval < 50;
    auto input = buttons.poll(false, pressed, now);
    if (input != device_ui::Action::None) {
      assert(input == device_ui::Action::Next);
      if (interval == 200) {
        assert(!sequence.busy());
      }
      assert(sequence.start(list, now, 1) == Result::Pending);
      ++clicks;
    }
    auto submit = [&](JsonObjectConst action, outputs::Ticket) {
      assert(input == device_ui::Action::Next); // Dispatch on the release tick.
      if (radio < clicks) {
        assert(action["type"] == "lora");
      }
      if (action["type"] == "lora") {
        ++radio;
      } else if (action["type"] == "udp") {
        ++udp;
      } else {
        return Result::Pending;
      }
      return Result::Sent;
    };
    sequence.poll(now, 1, false, submit, [](JsonObjectConst action) {
      return action["type"] != "ble_keyboard";
    });
    assert(radio == clicks && udp == clicks);
  }
  assert(clicks == 1000);
  printf("%u ms spacing, %u debounced clicks with immediate LoRa and UDP attempts\n", interval, clicks);
}

int main() {
  burst(200);
  burst(120);
}
