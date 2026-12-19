#pragma once
#include "device_ui.h"

namespace tbeam_supreme {
bool begin();
bool beginDisplay();
int batteryMillivolts();
inline device_ui::Action released(bool setup, radio_pairing::State pairing, uint32_t heldMs) {
  using device_ui::Action;
  if (pairing != radio_pairing::State::Off) {
    if (pairing == radio_pairing::State::Compare && heldMs >= 1000) {
      return Action::ConfirmRadioPairing;
    }
    return Action::CloseRadioPairing;
  }
  if (!setup && heldMs >= 3000) {
    return Action::OpenRadioPairing;
  }
  if (heldMs >= 1000) {
    return setup ? Action::CloseSetup : Action::OpenSetup;
  }
  return setup ? Action::None : Action::SelectNext;
}
device_ui::Action pollButton(bool setup, radio_pairing::State pairing);
void display(const device_ui::Snapshot &snapshot, bool usbReady);
}
