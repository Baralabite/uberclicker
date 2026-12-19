#pragma once
#include "device_ui.h"

namespace tbeam_supreme {
bool begin();
bool beginDisplay();
int batteryMillivolts();
inline device_ui::Action released(bool setup, radio_pairing::State pairing, uint32_t heldMs,
                                  ota_update::State update = ota_update::State::Off) {
  using device_ui::Action;
  using ota_update::State;
  if (update != State::Off) {
    if (update == State::Checking || update == State::Installing || update == State::Restarting) {
      return Action::None;
    }
    if (update == State::Available) {
      return heldMs >= 1000 ? Action::InstallUpdate : Action::CloseUpdates;
    }
    return heldMs >= 1000 ? Action::CloseUpdates : Action::CheckUpdate;
  }
  if (pairing != radio_pairing::State::Off) {
    if (pairing == radio_pairing::State::Compare && heldMs >= 1000) {
      return Action::ConfirmRadioPairing;
    }
    return Action::CloseRadioPairing;
  }
  if (!setup && heldMs >= 6000) {
    return Action::OpenUpdates;
  }
  if (!setup && heldMs >= 3000) {
    return Action::OpenRadioPairing;
  }
  if (heldMs >= 1000) {
    return setup ? Action::CloseSetup : Action::OpenSetup;
  }
  return setup ? Action::None : Action::SelectNext;
}
device_ui::Action pollButton(bool setup, radio_pairing::State pairing, ota_update::State update);
void display(const device_ui::Snapshot &snapshot, bool usbReady);
}
