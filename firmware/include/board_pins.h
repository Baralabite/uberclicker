#pragma once
#include <stdint.h>

namespace pins {
#if defined(CLIKKA_TBEAM_SUPREME)
constexpr uint8_t BootButton = 0;
constexpr uint8_t DisplaySda = 17;
constexpr uint8_t DisplayScl = 18;
constexpr uint8_t PmuSda = 42;
constexpr uint8_t PmuScl = 41;
constexpr uint8_t RadioClock = 12;
constexpr uint8_t RadioMiso = 13;
constexpr uint8_t RadioMosi = 11;
constexpr uint8_t RadioSelect = 10;
constexpr uint8_t RadioInterrupt = 1;
constexpr uint8_t RadioReset = 5;
constexpr uint8_t RadioBusy = 4;
constexpr float RadioTcxoVoltage = 1.8f;
#else
// ThinkNode M5 GPIO assignments.
constexpr uint8_t Buzzer = 9;
constexpr uint8_t PreviousButton = 21;
constexpr uint8_t NextButton = 14;
constexpr uint8_t ExpanderSda = 48;
constexpr uint8_t ExpanderScl = 47;
constexpr uint8_t DisplayPowerMask = 1 << 4;
constexpr uint8_t BacklightMask = 1 << 5;
constexpr uint8_t RadioPower = 46;
constexpr uint8_t GpsReset = 13;
constexpr uint8_t GpsPower = 11;
constexpr uint8_t RadioClock = 16;
constexpr uint8_t RadioMiso = 7;
constexpr uint8_t RadioMosi = 15;
constexpr uint8_t RadioSelect = 17;
constexpr uint8_t RadioInterrupt = 4;
constexpr uint8_t RadioReset = 6;
constexpr uint8_t RadioBusy = 5;
constexpr uint8_t BatterySense = 8;
constexpr uint8_t DisplayClock = 38;
constexpr uint8_t DisplayMosi = 45;
constexpr uint8_t DisplaySelect = 39;
constexpr uint8_t DisplayCommand = 40;
constexpr uint8_t DisplayReset = 41;
constexpr uint8_t DisplayBusy = 42;
constexpr float RadioTcxoVoltage = 3.3f;
#endif
} // namespace pins
