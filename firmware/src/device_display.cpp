#include "device_ui.h"
#include "board_pins.h"

#if defined(ARDUINO) && !defined(CLIKKA_TBEAM_SUPREME)
#include <Arduino.h>
#include <GxEPD2_BW.h>
#include <atomic>
namespace device_ui {
namespace {
QueueHandle_t frames = nullptr;
std::atomic<uint32_t> refreshes{0};
SPIClass screenSPI(HSPI);
GxEPD2_BW<GxEPD2_154_D67, 200> panel(GxEPD2_154_D67(pins::DisplaySelect, pins::DisplayCommand,
                                                    pins::DisplayReset, pins::DisplayBusy));
void displayTask(void *) {
  screenSPI.begin(pins::DisplayClock, -1, pins::DisplayMosi, pins::DisplaySelect);
  for (int pin : {pins::DisplaySelect, pins::DisplayCommand, pins::DisplayReset}) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, HIGH);
  }
  panel.epd2.selectSPI(screenSPI, SPISettings(4000000, MSBFIRST, SPI_MODE0));
  panel.init(0, true, 10, false);
  panel.setRotation(0);
  static Frame frame, previous;
  bool first = true;
  uint32_t lastStart = 0;
  for (;;) {
    if (xQueueReceive(frames, &frame, portMAX_DELAY) != pdPASS) {
      continue;
    }
    unsigned left = Frame::Width / 8, right = 0, top = Frame::Height, bottom = 0;
    if (!first) {
      uint32_t elapsed = uint32_t(millis() - lastStart);
      if (elapsed < 2500) {
        vTaskDelay(pdMS_TO_TICKS(2500 - elapsed));
      }
      // Replace any obsolete frame accumulated during the slow panel refresh.
      xQueueReceive(frames, &frame, 0);
      // Compare with the frame actually displayed, after coalescing queued work.
      for (unsigned y = 0; y < Frame::Height; ++y) {
        for (unsigned x = 0; x < Frame::Width / 8; ++x) {
          unsigned i = y * (Frame::Width / 8) + x;
          if (frame.pixels[i] == previous.pixels[i]) {
            continue;
          }
          if (x < left) {
            left = x;
          }
          if (x >= right) {
            right = x + 1;
          }
          if (y < top) {
            top = y;
          }
          if (y >= bottom) {
            bottom = y + 1;
          }
        }
      }
      if (!right) {
        continue;
      }
    }
    lastStart = millis();
    panel.fillScreen(GxEPD_WHITE);
    panel.drawBitmap(0, 0, frame.pixels, 200, 200, GxEPD_BLACK);
    if (first) {
      panel.display(false);
    } else {
      panel.displayWindow(left * 8, top, (right - left) * 8, bottom - top);
      panel.powerOff(); // displayWindow leaves panel driving voltages enabled.
    }
    previous = frame;
    if (first) {
      Serial.println("E-paper first refresh returned");
    }
    first = false;
    ++refreshes;
  }
}
} // namespace
bool beginDisplay() {
  if (frames) {
    return true;
  }
  frames = xQueueCreate(1, sizeof(Frame));
  if (!frames) {
    return false;
  }
  if (xTaskCreate(displayTask, "device-ui", 6144, nullptr, 1, nullptr) != pdPASS) {
    vQueueDelete(frames);
    frames = nullptr;
    return false;
  }
  return true;
}
void submitDisplay(const Frame &f) {
  if (frames) {
    xQueueOverwrite(frames, &f);
  }
}
uint32_t displayRefreshCount() {
  return refreshes.load();
}
} // namespace device_ui
#endif
