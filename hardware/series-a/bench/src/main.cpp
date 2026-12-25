// Assembly fixture only. Local physical key presses, no RF transmit or optical
// enable.
#include <Arduino.h>
#include <RadioLib.h>
#include <USB.h>
#include <USBHIDKeyboard.h>
#include <Wire.h>
#include <tusb.h>

#include "controls.h"
#ifdef HANDSET
#include <driver/gpio.h>
#include <esp_sleep.h>
#else
#include <Adafruit_SSD1306.h>
#endif

constexpr int nextKey = 40, backKey = 41;
Controls controls;
#ifdef HANDSET
constexpr int led = 42, vbusN = 48;
#endif
USBHIDKeyboard keyboard;
SX1262 radio = new Module(21, 9, 7, 8);
bool usbStarted = false, attached = false, radioReady = false;
void serviceUsb() {
#ifdef HANDSET
  bool present = digitalRead(vbusN) == LOW;
#else
  bool present = true;
#endif
  if (!present && attached) {
    tud_disconnect();
    attached = false;
  }
  if (present && !attached) {
    if (!usbStarted) {
      USB.productName("Clikka A fixture");
#ifdef HANDSET
      USB.usbAttributes(0xc0);  // self-powered
      USB.usbPower(2);
#else
      USB.usbPower(250);
#endif
      keyboard.begin();
      usbStarted = USB.begin();
      attached = usbStarted;
    } else
      attached = tud_connect();
  }
}

#ifdef HANDSET
constexpr int vetoN = 47, held = 18, imuInterrupt = 17;
constexpr uint8_t drv = 0x5a, imu = 0x6a;
bool haptic = false, motion = false, sampleOk = false;
uint32_t motionSince = 0;
bool reg(TwoWire& bus, uint8_t address, uint8_t r, uint8_t value) {
  bus.beginTransmission(address);
  bus.write(r);
  bus.write(value);
  return bus.endTransmission() == 0;
}
int readReg(TwoWire& bus, uint8_t address, uint8_t r) {
  bus.beginTransmission(address);
  bus.write(r);
  if (bus.endTransmission(false) != 0 ||
      bus.requestFrom(address, (uint8_t)1) != 1)
    return -1;
  return bus.read();
}
bool calibrate() {
  // Mounted C10-100 only. Conservative fixture values, no OTP writes.
  // LRA, 175 Hz initial guess, 2.04 V peak clamp. Check measured output.
  const uint8_t seq[][2] = {{1, 7},       {0x1a, 0xaa}, {0x16, 62},
                            {0x17, 96},   {0x1b, 0x98}, {0x1c, 0xf5},
                            {0x1d, 0x80}, {0x1e, 0x30}, {0x0c, 1}};
  for (const auto& p : seq)
    if (!reg(Wire, drv, p[0], p[1])) return false;
  uint32_t start = millis();
  while (readReg(Wire, drv, 0x0c) != 0) {
    if (millis() - start > 2000) {
      reg(Wire, drv, 1, 0x40);
      return false;
    }
    delay(10);
  }
  int status = readReg(Wire, drv, 0);
  return status >= 0 && !(status & 0x0b) && reg(Wire, drv, 1, 0) &&
         reg(Wire, drv, 3, 6) && reg(Wire, drv, 4, 5) && reg(Wire, drv, 5, 0);
}
void busOff() {
  Wire1.end();
  pinMode(15, INPUT);
  pinMode(16, INPUT);
  sampleOk = false;
}
void serviceMotion() {
  bool down = digitalRead(held);
  if (down != motion) {
    motion = down;
    motionSince = millis();
    if (!motion) busOff();
  }
  if (!down) return;
  if (!sampleOk && millis() - motionSince > 35) {
    motionSince = millis();
    if (!Wire1.begin(15, 16, 100000)) return;
    Wire1.setTimeOut(5);
    // BDU + auto increment, accel and gyro at 104 Hz, data-ready to INT1.
    if (readReg(Wire1, imu, 0x0f) != 0x6c || !reg(Wire1, imu, 0x12, 0x44) ||
        !reg(Wire1, imu, 0x10, 0x40) || !reg(Wire1, imu, 0x11, 0x40) ||
        !reg(Wire1, imu, 0x0d, 3)) {
      busOff();
      return;
    }
    sampleOk = true;
  }
  if (sampleOk && digitalRead(imuInterrupt) && digitalRead(held)) {
    Wire1.beginTransmission(imu);
    Wire1.write(0x22);
    if (Wire1.endTransmission(false) != 0 ||
        Wire1.requestFrom(imu, (uint8_t)12) != 12) {
      busOff();
      return;
    }
    // Gyro XYZ then acceleration XYZ, raw little-endian samples.
    int16_t axes[6];
    for (auto& v : axes) {
      uint8_t lo = Wire1.read();
      v = lo | (Wire1.read() << 8);
    }
    digitalWrite(led, abs(axes[0]) + abs(axes[1]) + abs(axes[2]) > 1800);
  }
}

bool wakeReady = false;
bool setupWake() {
  // A1 has external bias on all four inputs. Keep the optical veto asserted.
  for (int p : {nextKey, backKey, held, vbusN}) {
    auto gpio = static_cast<gpio_num_t>(p);
    auto level = p == held ? GPIO_INTR_HIGH_LEVEL : GPIO_INTR_LOW_LEVEL;
    if (gpio_sleep_sel_dis(gpio) != ESP_OK ||
        gpio_wakeup_enable(gpio, level) != ESP_OK)
      return false;
  }
  return gpio_sleep_sel_dis(static_cast<gpio_num_t>(vetoN)) == ESP_OK &&
         esp_sleep_enable_gpio_wakeup() == ESP_OK;
}

void sleepIfIdle() {
  if (!wakeReady ||
      !controls.idle(millis(), motion, attached || !digitalRead(vbusN)))
    return;
  digitalWrite(vetoN, LOW);
  digitalWrite(led, LOW);
  const bool standby = reg(Wire, drv, 1, 0x40);
  // SX1262 was put to sleep at startup. This fixture never starts Wi-Fi or BLE.
  // Recheck after I2C. Level wake covers a press during sleep entry.
  if (digitalRead(nextKey) && digitalRead(backKey) && !digitalRead(held) &&
      digitalRead(vbusN)) {
    const esp_err_t status = esp_light_sleep_start();
    if (status != ESP_OK && status != ESP_ERR_SLEEP_REJECT) wakeReady = false;
  }
  controls.lastActivity = millis();
  if (haptic) haptic = standby && reg(Wire, drv, 1, 0);
}
#else
Adafruit_SSD1306 oled(128, 64, &Wire, -1);
bool panel = false;
void show(const char* message) {
  if (!panel) return;
  oled.clearDisplay();
  oled.setCursor(0, 0);
  oled.setTextColor(SSD1306_WHITE);
  oled.setTextSize(1);
  oled.println("CLIKKA  /  RX  A");
  oled.println();
  oled.println(radioReady ? "SX1262 OK   917 MHz" : "SX1262 FAILED");
  oled.println("BENCH   /   RF SILENT");
  oled.println();
  oled.setTextSize(2);
  oled.println(message);
  oled.display();
}
#endif

void setup() {
#ifdef HANDSET
  digitalWrite(vetoN, LOW);
  pinMode(vetoN, OUTPUT);
  digitalWrite(vetoN, LOW);  // also held low by R16 during reset
  for (int p : {15, 16, imuInterrupt, held, vbusN}) pinMode(p, INPUT);
  pinMode(led, OUTPUT);
#endif
  pinMode(nextKey, INPUT);
  pinMode(backKey, INPUT);
  serviceUsb();
  Wire.begin(38, 39, 100000);
  SPI.begin(4, 5, 6, 21);
  radioReady =
      radio.begin(917.0, 125.0, 7, 5, RADIOLIB_SX126X_SYNC_WORD_PRIVATE, 0, 8,
                  3.0) == RADIOLIB_ERR_NONE &&
      radio.setDio2AsRfSwitch(true) == RADIOLIB_ERR_NONE &&
      radio.sleep() == RADIOLIB_ERR_NONE;
#ifdef HANDSET
  haptic = calibrate();
  wakeReady = setupWake();
  controls.lastActivity = millis();
#else
  for (uint8_t addr : {0x3c, 0x3d}) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0 &&
        oled.begin(SSD1306_SWITCHCAPVCC, addr, false, false)) {
      panel = true;
      break;
    }
  }
  show("LOCAL HID");
#endif
}
void loop() {
  serviceUsb();
#ifdef HANDSET
  serviceMotion();
#endif
  int keys = (!digitalRead(nextKey)) | ((!digitalRead(backKey)) << 1);
  int event = controls.update(millis(), keys);
  if (event) {
    if (attached && tud_mounted() && !tud_suspended())
      keyboard.write(event == 1 ? KEY_PAGE_DOWN : KEY_PAGE_UP);
#ifdef HANDSET
    if (haptic) reg(Wire, drv, 0x0c, 1);
#else
    show(event == 1 ? "PAGE DOWN" : "PAGE UP");
#endif
  }
#ifdef HANDSET
  if (!motion)
    digitalWrite(led, keys || ((!wakeReady || !haptic || !radioReady) &&
                               millis() % 500 < 100));
  sleepIfIdle();
#endif
  delay(2);
}
