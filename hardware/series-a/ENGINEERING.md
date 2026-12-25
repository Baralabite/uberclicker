# Electrical review and first power-up

## Laser and motion behaviour

The top button has a separate safety function. SW3 is a normally open contact between 3V3 and HELD. Q3 is a series P-channel cutoff downstream of the contact. Its drain is the only board source for J4 pin 1. No GPIO connects directly to HELD, the gate of Q3 or the laser supply. The candidate laser has its own driver. Never fit a bare diode.

R15 and C10 filter contact bounce with a nominal 4.7 ms time constant. [U5](https://www.ti.com/product/SN74LVC1G17) converts the filtered press to a clean edge. [U6](https://www.ti.com/product/SN74LVC1G74) clocks a fixed logic one. Its inverted output on pin 3 drives Q3. The ESP32 can clear that latch using GPIO47. R16 pulls clear low at reset. GPIO47 high releases the veto and cannot clock the latch. There is no software trigger. U5 also powers the motion rail through R17. A veto leaves motion available while the operator is holding the button.

| Physical condition | Veto input | Expected laser supply | IMU |
|---|---|---|---|
| Released | Either | Open at SW3 | Off after filter decay |
| Fresh filtered press | GPIO47 high beforehand | On while held | On |
| Fresh press during reset or inhibition | Low | Off | On |
| Assert veto during hold | Low | Off immediately through Q3 | On |
| Clear veto with stable button still down | Returns high | Remains off until release and another press | On |

The logic assumes a stable press and valid rails. The latch can retain its preceding state while the contact is open. A broken or welded switch, Q3 short, slow rails, bounce and a veto change inside the filter delay require separate tests. The design does not prove single-fault safety. Do not release the veto during a press. In production, hold low until the button is confirmed released for at least 50 ms, assert low on timeout, fault, suspend or setup, and require another clean release. If a maximum exposure time must survive software failure, add an independent hardware timeout before release. Keep the optical hazard bounded by the laser module itself.

**Test first with J4 empty, then with a 150 Ω, 0.25 W dummy load.** Scope SW3 output, EDGE, VETO_N, J4 and MOTION. Check the table across fresh and depleted cells. Hold SW3 during boot and reset, remove and restore USB, exercise brownout, contact chatter, veto toggling and rapid re-press. Reject any unintended pulse into the dummy load. Check pulse currents against [B3U-1000P contact ratings](https://www.mouser.com/datasheet/2/307/en_b3u-3476507.pdf), including any input capacitor in the final optical module. Optical validation is a separate lab task.

## Signal map

| Interface | GPIO or connection | Notes |
|---|---|---|
| Native USB | DM 19, DP 20 | 22 Ω series, ESD pair, separate CC pull-downs. TX GPIO48 low means VBUS present via Q2. |
| Radio inside U1 | SCK 4, MISO 5, MOSI 6, CS 21, reset 7, BUSY 8, IRQ 9 | SX1262 DIO2 RF switch, DIO3 **3.0 V** for TCXO and switch. See [Wio-S3 datasheet §2](https://files.seeedstudio.com/wiki/SenseCAP/Wio-S3/Wio-S3_Module_Datasheet_V1.0.pdf). |
| SW1, SW2, D3 | 40, 41, 42 | Active-low keys with 2.7 kΩ pull-ups. Active-high green LED on TX. RX omits D3 and R11 and leaves GPIO42 unused. |
| Main I²C | SDA 38, SCL 39 | TX DRV2605L at 0x5A. RX SSD1306 at 0x3C or 0x3D with breakout pull-ups. |
| Optical veto | 47 | Low or high impedance inhibits. Keep low in test firmware. |
| Motion I²C | SDA 15, SCL 16 | [LSM6DSOXTR](https://www.st.com/resource/en/datasheet/lsm6dsox.pdf) mode 1, address 0x6A, WHO_AM_I 0x6C. Pull-ups use MOTION only. |
| Motion interrupt and press | INT1 17, rail sense 18 | IRQ for data ready, GPIO18 high follows the filtered hold. Both are [RTC-capable](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/system/sleep_modes.html). A powered-off IMU cannot detect pickup. |
| Recovery | TP1 EN, TP2 GPIO0, TP3 GND | Accessible with the front removed. Hold BOOT to GND, pulse EN low, then release BOOT for USB download. Confirm ROM enumeration before programming. |

Keep GPIO15–18 high impedance when released. Never drive them high into an unpowered IMU. Validate MOTION rail levels with I²C active and off-state leakage after release. R17 limits nominal initial capacitor current to about 18 mA. Check inrush, rail droop, decoupling and start-up time on the assembled board. Gyro samples can lag the first press. Ignore shock from the haptic actuator in any motion algorithm.

## Power and USB checks

- TX J2 pin 1 is ground and pin 2 is battery positive. F1 protects the pack line and Q1 is reversed for reverse-polarity protection. Verify low-temperature turn-on and fuse clearing with a protected test supply. Two series alkaline or two matched NiMH cells only. No 10440 cells, no mixed cells, no charging. No mechanical master disconnect or cell-voltage monitor is fitted. Remove cells for storage until sleep current is proven.
- A1 uses the fixed 3.3 V [TPS63001DRCR](https://www.ti.com/lit/ds/symlink/tps63001.pdf), 2.2 µH [L1](https://product.tdk.com/en/search/inductor/inductor/smd/info?part_no=SPM3015T-2R2M-LR), 10 µF input, two 10 µF output capacitors and a 100 Ω / 100 nF filter on VINA and EN. Start-up needs at least 1.9 V at the converter, operation at least 1.8 V. The published up-to-800 mA boost figure applies above 2.4 V. The [Wio-S3](https://files.seeedstudio.com/wiki/SenseCAP/Wio-S3/Wio-S3_Module_Datasheet_V1.0.pdf) calls for at least 500 mA supply capability. At 2.0 V input, 500 mA out and assumed 85% efficiency the converter draws about 0.97 A before accounting for battery path sag. This approaches F1's 1 A rating. Check transient and continuous fuse derating, cold starts, current waveforms, holder resistance and rail droop. The [prototype checklist](PROTOTYPE.md) specifies a load sweep. No run-time claim. Keep Wi-Fi disabled and schedule haptics after RF until measured.
- RX uses an [AP2112K-3.3](https://www.diodes.com/part/view/AP2112) from USB. At 5 V, 150 mA means 0.255 W of LDO heat. Verify inrush, start-up draw before configuration, USB suspend current, temperature, drops and overcurrent behaviour. Gate OLED/radio or revise power circuitry if host budgets are exceeded.
- On both units test plug reversal, hot plugging, brownouts, ESD, cable strains, HID key-up and host sleep. The [ESP32-S3 USB stack](https://docs.espressif.com/projects/esp-idf/en/latest/esp32s3/api-reference/peripherals/usb_device.html) requires correct VBUS handling for self-powered TX. Confirm no D+ pull-up without VBUS, including ROM reset. Confirm no path that charges the AAA pack. Obtain a permitted VID/PID arrangement before sale.
- The 0.20 mm data traces have a nominal 0.26 mm gap on the coupled straight section over L2. Confirm 90 Ω differential against the chosen stack-up and adjust before fabrication. Review breakout stubs, return paths, connector shielding and series values with [Espressif's layout guidance](https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32s3/pcb-layout-design.html).

## Fixture firmware

The two builds in [bench](bench/platformio.ini) are isolated from the live product. No device was flashed. Fit both antennas or rated 50 Ω terminations before applying power. Confirm supplier preloaded firmware and handle initial programming under controlled RF conditions. Use a test computer with a blank document. Each deliberate local press sends Page Down or Page Up over native USB. The RX fixture maps its two local buttons to those same keys for testing. There are no remote keystrokes. On RX confirm the OLED, key labels and radio startup message. On TX verify short tactile clicks and rotate the unit while holding SW3 to exercise the motion indicator. On TX a repeating LED flash at rest indicates a wake configuration, radio or peripheral setup failure.

The driver calibrates at boot, which may move the actuator. The provisional [DRV2605L](https://www.ti.com/lit/ds/symlink/drv2605l.pdf) settings select library 6, effect 5, with a roughly 2.04 V peak clamp. Measure actual motor RMS, calibration success, braking and audible noise after bonding. Tune before shipping.

Both builds initialise the SX1262 and put it to sleep. There is no over-the-air transmission, optical permission, commercial USB identity, pairing, cue authentication or full Clikka firmware port in the fixture. For the product port reuse [the existing broadcast implementation](../../firmware/include/radio_broadcast.h) and pairing protections. Preserve 917 MHz, BW125, CR4/5, private sync, preamble 8, CRC2 and matching SF7 or SF12. Validate pairing without a TX display, replay handling, acknowledgements during pairing, USB serial configuration alongside HID and duplicate suppression with existing receivers. Never flash the M5 or T-Beam binaries onto these boards.

## TX light sleep

The isolated TX fixture uses a 120 second idle timeout on battery power, configurable in [controls.h](bench/src/controls.h). [ESP32-S3 light sleep](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/system/sleep_modes.html) allows independent high and low digital wake inputs and preserves RAM. The current Next and Back pins are outside the RTC wake set for deep sleep.

- Next and Back wake on low GPIO40 and GPIO41. The regular 25 ms debounce path handles the first stable press once. Holding a button does not repeat. A key held at cold boot requires release before arming. A tap shorter than the debounce window after resume can be ignored.
- The upper key wakes on filtered GPIO18 high. Motion follows the physical hold. The laser veto remains asserted, including in sleep. USB insertion wakes on GPIO48 low. While VBUS is present the fixture stays awake.
- The LED goes dark, the haptic driver is commanded into standby and the SX1262 stays asleep. Disabled Wi-Fi and BLE remain off. Once the live protocol is ported, quiesce radios and wait for outstanding cue, pairing and haptic activity before sleeping. Explicit light sleep drops Wi-Fi/BLE connections. Reconnect on wake or use the supported connected power-saving mode if a link must persist. Prioritise the first LoRa action.
- For a desktop test run `c++ -std=c++17 bench/tests/controls.cpp -o /tmp/clikka-controls && /tmp/clikka-controls`. This checks software timing and key events only. On hardware log current, press duration, time to first action, missed or duplicate presses, unexpected wakeups and USB attach through repeated cycles. Verify the optical veto on a dummy load. The wireless first cue still requires the product port and T-Beam test.
