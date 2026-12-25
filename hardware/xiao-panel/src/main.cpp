// Only for Seeed SS102010611 with the mezzanine LoRa board.
#include <Arduino.h>

#include "buttons.h"
#ifdef CLIKKA_PANEL_LORA
#include "link.h"
static_assert(ARDUINO_USB_CDC_ON_BOOT && ARDUINO_USB_MODE);
#else
#include <USB.h>
#include <USBHIDKeyboard.h>
#include <tusb.h>
static_assert(!ARDUINO_USB_CDC_ON_BOOT && !ARDUINO_USB_MODE);
USBHIDKeyboard keyboard;
#endif
static_assert(D0 == 1 && D1 == 2 && D3 == 4);
Buttons keys;
void setup() {
  for (int pin : {D0, D1, D3}) pinMode(pin, INPUT_PULLUP);
  // The Wio user LED on GPIO48 is active high. GPIO21 is its user key.
  pinMode(48, OUTPUT);
  digitalWrite(48, LOW);
#ifdef CLIKKA_PANEL_LORA
  Serial.begin(115200);
  panel::begin();
#else
  USB.productName("Clikka panel test");
  keyboard.begin();
  USB.begin();
#endif
}

void loop() {
  uint8_t mask = (!digitalRead(D0)) | ((!digitalRead(D1)) << 1) |
                 ((!digitalRead(D3)) << 2);
  uint8_t event = keys.poll(millis(), mask);
  digitalWrite(48, mask != 0);
#ifdef CLIKKA_PANEL_LORA
  panel::tick(event);
#else
  if (event && tud_mounted() && !tud_suspended())
    keyboard.write(event == 1 ? KEY_PAGE_DOWN : KEY_PAGE_UP);
#endif
  delay(2);
}
