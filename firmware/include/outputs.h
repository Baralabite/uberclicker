#pragma once
#include <Arduino.h>
#include <ArduinoJson.h>
#include <BLEServer.h>
#include <vector>
#include "action_sequence.h"
#include "radio_broadcast.h"
namespace outputs {
BLEServer *begin();
#if defined(CLIKKA_TBEAM_SUPREME)
bool usbKeyboardConnected();
#endif
bool configureName(const char *name);
output_safety::BluetoothStatus bluetoothStatus(bool keyboardEnabled, bool midiEnabled);
void poll();
void pause(bool paused);
void configureEndpoints(JsonObjectConst profile);
struct WifiNetwork {
  char ssid[33], password[64];
};
void configureWifi(const std::vector<WifiNetwork> &networks);
Result submit(JsonObjectConst profile, const radio_broadcast::Packet &packet,
              bool (*lora)(const radio_broadcast::Packet &) = nullptr,
              bool (*radioReady)() = nullptr);
bool takeResult(Result &result);
bool busy();
bool eventActive();
void securityPasskey(uint32_t key);
void clearBonds();
bool bondsCleared();
void setupWindow(bool open);
bool forgetWifi();
} // namespace outputs
