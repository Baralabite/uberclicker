#pragma once
#include <ArduinoJson.h>
#include "output_safety.h"

namespace outputs {
enum class Result : uint8_t { Rejected, Pending, Submitted, Sent, Unknown };
struct Ticket {
  uint32_t click;
  uint8_t index;
};
struct Completion {
  Ticket ticket;
  Result result;
};

// Track the latest click only. Independent workers can finish in any order.
class ActionSequence {
  JsonDocument actions;
  uint32_t started = 0, epoch = 0, click = 0;
  uint8_t remaining = 0, pending = 0;
  bool running = false, available = false;
  bool failed = false, uncertain = false, submitted = false, sent = false;
  Result result = Result::Rejected;

  enum Priority { Radio, Local, Network };
  static Priority priority(JsonObjectConst action) {
    if (action["type"] == "lora") {
      return Radio;
    }
    if (action["type"] == "usb_companion" || action["type"] == "ble_keyboard" || action["type"] == "ble_midi") {
      return Local;
    }
    return Network;
  }
  void record(Result value) {
    failed |= value == Result::Rejected;
    uncertain |= value == Result::Unknown;
    submitted |= value == Result::Submitted;
    sent |= value == Result::Sent;
  }
  void finish() {
    if (uncertain || (failed && (sent || submitted))) {
      result = Result::Unknown;
    } else if (failed) {
      result = Result::Rejected;
    } else {
      result = submitted ? Result::Submitted : Result::Sent;
    }
    running = false;
    available = true;
    actions.clear();
  }

public:
  static constexpr size_t MaxActions = 8;
  uint32_t issuedAt() const { return started; }
  bool busy() const { return running; }
  Result start(JsonArrayConst list, uint32_t now, uint32_t generation) {
    if (!list || list.size() > MaxActions) {
      return Result::Rejected;
    }
    running = available = false;
    auto enabled = actions.to<JsonArray>();
    for (auto group : {Radio, Local, Network}) {
      for (JsonObjectConst action : list) {
        if (action["enabled"] == true && priority(action) == group) {
          enabled.add(action);
        }
      }
    }
    if (actions.overflowed()) {
      actions.clear();
      return Result::Rejected;
    }
    ++click;
    started = now;
    epoch = generation;
    remaining = (1u << enabled.size()) - 1;
    pending = 0;
    failed = uncertain = submitted = sent = false;
    running = true;
    return Result::Pending;
  }
  void complete(Completion completion) {
    Ticket ticket = completion.ticket;
    if (!running || ticket.click != click || ticket.index >= MaxActions ||
        !(pending & (1u << ticket.index))) {
      return;
    }
    pending &= ~(1u << ticket.index);
    record(completion.result);
  }
  template <class Submit, class Ready>
  void poll(uint32_t now, uint32_t generation, bool paused, Submit submit, Ready ready) {
    if (!running) {
      return;
    }
    if (!output_safety::current(paused, epoch, generation, started, now)) {
      failed |= remaining != 0;
      uncertain |= pending != 0;
      finish();
      return;
    }
    // A held key, busy radio or outstanding response only affects its own action.
    for (uint8_t i = 0; remaining && i < actions.size(); ++i) {
      const uint8_t bit = 1u << i;
      if (!(remaining & bit)) {
        continue;
      }
      JsonObjectConst action = actions[i];
      Result value = Result::Rejected;
      if (priority(action) != Local || uint32_t(now - started) < output_safety::LocalTimeoutMs) {
        if (!ready(action)) {
          continue;
        }
        value = submit(action, Ticket{click, i});
      }
      remaining &= ~bit;
      if (value == Result::Pending) {
        pending |= bit;
      } else {
        record(value);
      }
    }
    if (!remaining && !pending) {
      finish();
    }
  }
  bool takeResult(Result &value) {
    if (!available) {
      return false;
    }
    available = false;
    value = result;
    return true;
  }
};
} // namespace outputs
