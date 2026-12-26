#include "device_ui.h"

namespace device_ui {
namespace {
constexpr uint32_t DebounceMs = 25, ResetHoldMs = 3000;
}

void Controller::setSnapshot(const Snapshot &s) {
  bool remotePauseChanged = snapshot_.role == Role::Tx && view_ == View::Home &&
                            ((s.remote.state == RemoteState::Pending) !=
                             (snapshot_.remote.state == RemoteState::Pending));
  if (s.radioPairing != snapshot_.radioPairing || s.paused != snapshot_.paused || s.setup != snapshot_.setup ||
      s.recoveryRequired != snapshot_.recoveryRequired || s.update.state != snapshot_.update.state || remotePauseChanged) {
    if (raw_[0] || raw_[1] || stable_[0] || stable_[1]) {
      draining_ = true;
    }
    hold_ = false;
    if (view_ == View::ResetArmed || view_ == View::ResetChoice) {
      view_ = View::Home;
      selection_ = 0;
    }
  }
  Setup oldSetup = snapshot_.setup;
  bool enteringRecovery = s.recoveryRequired && !snapshot_.recoveryRequired;
  snapshot_ = s;
  if (s.recoveryRequired) {
    if (enteringRecovery || view_ == View::Setup || view_ == View::Updates ||
        view_ == View::Device) {
      view_ = View::Home;
      selection_ = 0;
    }
  } else if (s.radioPairing != radio_pairing::State::Off) {
    view_ = View::RadioPairing;
  } else if (view_ == View::RadioPairing) {
    view_ = View::Home;
  } else if (s.update.state != ota_update::State::Off) {
    view_ = View::Updates;
    hold_ = false;
  } else if (s.setup == Setup::RemoteEditing) {
    // Physical receiver menus/reset remain available during a remote edit.
    if (view_ == View::Home || oldSetup != Setup::RemoteEditing) {
      view_ = View::Setup;
    }
  } else if (s.setup != Setup::None) {
    view_ = View::Setup;
    hold_ = false;
  } else if (oldSetup != Setup::None) {
    view_ = View::Home;
  }
}
bool Controller::cuesPaused() const {
  return snapshot_.update.state != ota_update::State::Off || snapshot_.paused ||
         snapshot_.recoveryRequired || snapshot_.setup != Setup::None ||
         snapshot_.remote.state == RemoteState::Pending || view_ != View::Home;
}
Action Controller::gesture(Button button) {
  if (snapshot_.recoveryRequired) {
    if (view_ == View::Home || view_ == View::Setup) {
      if (button == Button::Both) {
        view_ = View::Menu;
        selection_ = 0;
      }
      return Action::None;
    }
    if (view_ == View::Menu) {
      if (button == Button::Both) {
        view_ = View::Home;
      } else if (button == Button::First) {
        selection_ = 1 - selection_;
      } else {
        view_ = selection_ == 0 ? View::ResetChoice : View::Home;
        selection_ = 0;
      }
      return Action::None;
    }
  }
  if (snapshot_.setup == Setup::RemoteEditing && (view_ == View::Home || view_ == View::Setup)) {
    if (button == Button::Both) {
      view_ = View::Menu;
      selection_ = 0;
    }
    return Action::None;
  }
  if (view_ == View::RadioPairing) {
    using radio_pairing::State;
    if (button == Button::Second && snapshot_.radioPairing == State::Compare) {
      return Action::ConfirmRadioPairing;
    }
    if (button != Button::Second || snapshot_.radioPairing == State::Saved ||
        snapshot_.radioPairing == State::Failed || snapshot_.radioPairing == State::Unconfirmed) {
      return Action::CloseRadioPairing;
    }
    return Action::None;
  }
  if (view_ == View::Updates) {
    using ota_update::State;
    State state = snapshot_.update.state;
    if (state == State::Checking || state == State::Installing || state == State::Restarting) {
      return Action::None;
    }
    if (button != Button::First) {
      view_ = View::Home;
      return Action::CloseUpdates;
    }
    if (state == State::Available && snapshot_.battery == Battery::Low) {
      return Action::None;
    }
    return state == State::Available ? Action::InstallUpdate : Action::CheckUpdate;
  }
  if (view_ == View::ResetChoice) {
    if (button == Button::First) {
      selection_ = 1 - selection_;
    } else if (button == Button::Second && selection_ == 1) {
      view_ = View::ResetArmed;
      hold_ = false;
    } else {
      view_ = View::Home;
      selection_ = 0;
    }
    return Action::None;
  }
  if (view_ == View::ResetArmed) {
    view_ = View::Home;
    return Action::None;
  }
  if (view_ == View::Setup) {
    view_ = View::Home;
    return Action::CloseSetup;
  }
  if (button == Button::Both) {
    view_ = view_ == View::Home ? View::Menu : View::Home;
    selection_ = 0;
    return Action::None;
  }
  if (view_ == View::Receivers) {
    if (button == Button::First) {
      unsigned pages = (summarizeReceivers(snapshot_).paired + 2) / 3;
      selection_ = (selection_ + 1) % (pages ? pages : 1);
    } else {
      view_ = View::Menu;
      selection_ = 0;
    }
    return Action::None;
  }
  if (view_ == View::CloudPairing) {
    if (button == Button::Second) {
      view_ = View::Menu;
      selection_ = 2;
      return Action::None;
    }
    return snapshot_.cloudEnabled && snapshot_.wifiConnected && !snapshot_.cloudLinked &&
                   !snapshot_.cloudCode[0]
               ? Action::RetryCloud
               : Action::None;
  }
  if (view_ == View::Menu || view_ == View::Device) {
    const unsigned backlight = snapshot_.role == Role::Tx ? 6 : 5;
    if (button == Button::First) {
      selection_ = (selection_ + 1) % (backlight + 1);
      return Action::None;
    }
    if (selection_ == backlight) {
      return Action::ToggleBacklight;
    }
    unsigned chosen = selection_;
    selection_ = 0;
    if (chosen == 0) {
      view_ = View::RadioPairing;
      return Action::OpenRadioPairing;
    }
    if ((snapshot_.role == Role::Tx && chosen == 5) ||
        (snapshot_.role == Role::Rx && chosen == 3)) {
      return Action::OpenUpdates;
    }
    if (snapshot_.role == Role::Tx) {
      if (chosen == 4) {
        view_ = View::Receivers;
        return Action::None;
      }
      if (chosen == 1) {
        view_ = View::Setup;
        return Action::OpenSetup;
      }
      if (chosen == 2) {
        view_ = View::CloudPairing;
        return Action::None;
      }
      view_ = View::ResetChoice;
    } else {
      if (chosen == 1) {
        view_ = View::Setup;
        return Action::OpenSetup;
      }
      view_ = chosen == 2 ? View::ResetChoice : View::Home;
    }
    return Action::None;
  }
  if (cuesPaused()) {
    return Action::None;
  }
  if (snapshot_.role == Role::Rx) {
    return summarizeReceivers(snapshot_).paired
               ? (button == Button::First ? Action::SelectPrevious : Action::SelectNext)
               : Action::None;
  }
  return button == Button::First ? Action::Previous : Action::Next;
}
Action Controller::poll(bool b1, bool b2, uint32_t now) {
  bool input[2] = {b1, b2}, released[2] = {};
  if (!ready_) {
    if (!b1 && !b2) {
      ready_ = true;
    }
    return Action::None;
  }
  for (unsigned i = 0; i < 2; ++i) {
    if (input[i] != raw_[i]) {
      raw_[i] = input[i];
      changed_[i] = now;
    }
    if (stable_[i] != raw_[i] && uint32_t(now - changed_[i]) >= DebounceMs) {
      stable_[i] = raw_[i];
      if (stable_[i]) {
        seen_[i] = true;
      } else {
        released[i] = seen_[i];
        seen_[i] = false;
      }
    }
  }
  if (draining_) {
    if (!b1 && !b2 && !stable_[0] && !stable_[1]) {
      draining_ = false;
      chord_ = false;
      chordReady_ = false;
    }
    return Action::None;
  }
  // Latch raw overlap before debounce so even a brief chord cannot leak a cue.
  if (b1 && b2) {
    chord_ = true;
  }
  if (chord_) {
    if (stable_[0] && stable_[1]) {
      chordReady_ = true;
    }
    if (view_ == View::ResetArmed) {
      if (!b1 || !b2) {
        hold_ = false;
        view_ = View::Home;
        draining_ = true;
        return Action::None;
      }
      if (!hold_ && b1 && b2 && stable_[0] && stable_[1]) {
        hold_ = true;
        holdStart_ = now;
      }
      if (hold_ && uint32_t(now - holdStart_) >= ResetHoldMs) {
        hold_ = false;
        draining_ = true;
        view_ = View::Home;
        return Action::FactoryReset;
      }
    }
    if (!b1 && !b2 && !stable_[0] && !stable_[1]) {
      bool emit = chordReady_;
      chord_ = false;
      chordReady_ = false;
      return emit ? gesture(Button::Both) : Action::None;
    }
    return Action::None;
  }
  if (released[0]) {
    return gesture(Button::First);
  }
  if (released[1]) {
    return gesture(Button::Second);
  }
  return Action::None;
}
} // namespace device_ui
