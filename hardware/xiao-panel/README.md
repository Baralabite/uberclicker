# Clikka • XIAO panel prototype

Build one handheld to test thumb reach, click feel, USB keyboard events and a short-range link to an existing Clikka T-Beam Supreme SX1262. No bare PCB order. Allow about an hour for wiring and setup after printing, plus debugging. The separate A2 hardware project stays unchanged.

![Panel wiring](wiring.png)

## Buy once

Core Electronics Australia, one of each. Listings showed these four parts in stock at the time of review. Check checkout for current availability, dispatch and delivery to 4300.

| Part | Use | AUD incl. GST |
|---|---|---:|
| [Seeed SS102010611](https://core-electronics.com.au/xiao-esp32s3-meshtastic-lora-wio-sx1262-wireless-communication-device.html) | XIAO ESP32-S3, mezzanine Wio-SX1262 and two test antennas | 21.20 |
| [ADA1504 green](https://core-electronics.com.au/16mm-panel-mount-momentary-pushbutton-green.html) | Next, centre | 2.15 |
| [ADA1445 red](https://core-electronics.com.au/16mm-panel-mount-momentary-pushbutton-red.html) | Back, lower | 2.30 |
| [ADA1502 yellow](https://core-electronics.com.au/16mm-panel-mount-momentary-pushbutton-yellow.html) | Hold, upper | 2.25 |
| **Parts total** | Three 16 mm normally open momentary panel switches | **27.90** |

Standard from $7 gives $34.90. Express from $11 gives $38.90. Allow extra for ~1 m of thin stranded hookup wire, insulation, double-sided foam tape, filament, a USB-C data cable and an existing 5 V USB supply or power bank. No orders placed. The [kit contents](https://wiki.seeedstudio.com/wio_sx1262_with_xiao_esp32s3_kit/) include separate LoRa and 2.4 GHz antennas. Confirm both are present.

**Order the complete kit for this firmware.** The [separate $10.05 radio](https://core-electronics.com.au/xiao-wio-sx1262-lora-module.html) and $16.10 XIAO would cost $26.15 before switches. The [113010003 header board](https://files.seeedstudio.com/products/113010003/Wio-SX1262%20for%20XIAO%20V1.0.pdf) takes pins used here for keys. The [102010611 stack](https://files.seeedstudio.com/products/SenseCAP/Wio_SX1262/Schematic_Diagram_Wio-SX1262_for_XIAO.pdf) uses the 30-pin connector. Check the actual board and SKU before soldering.

## Build in stages

1. For the fastest hand test, drill a 2 mm plastic sheet 44 × 126 mm. Centre the three holes 22 mm from the left, at 24, 53 and 82 mm from the antenna end. Use 16 mm holes and deburr. Alternatively print [coupon.stl](print/coupon.stl) to test hole clearance, then [panel16.stl](print/panel16.stl) face down and [tray.stl](print/tray.stl) open side up. PLA or PETG, 0.2 mm layers, three walls. Holes include 0.35 mm diametral allowance. Tape keeps the lid on. There are no fasteners or snap catches.
2. For a larger green key, substitute [ADA3433](https://core-electronics.com.au/mini-led-arcade-button-24mm-green.html) at $5.45, total $31.20 before delivery. It showed a lead time. Use [panel24.stl](print/panel24.stl) or drill only the middle hole to 24 mm. Identify the two switch terminals with a continuity meter and insulate the two unused LED tabs. Verify the [button drawing](https://www.adafruit.com/product/3433) against the delivered nut and terminals. Both lids fit the same tray. Panel switches make the mock-up 35 mm deep before buttons. The A2 body is slimmer.
3. With all power disconnected, fit switches through the front and secure from behind. Test for an open circuit at rest and continuity while held. Daisy-chain one lug of each to GND. Solder the other lugs separately to the **XIAO edge pads** as shown. With USB pointing up on the board, D0 is top left, D1 immediately below, skip D2, then D3. GND is second down on the right. Rotate the entire assembly for installation with USB at the bottom. Do not solder across both boards. The [pin map](https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/) gives D0 = GPIO1, D1 = GPIO2 and D3 = GPIO4. Internal pull-ups are enabled. No resistors or connections to power pins are needed.
4. Fit the antenna leads before powering the stack, 915 MHz to Wio and 2.4 GHz to the XIAO. Keep them separate outside the upper end using the slots and strain relief. Start with the included antennas. [sma.stl](print/sma.stl) is an alternative rear tray for the [two external SMA assemblies](../series-a/TX-ANTENNAS.md) once you want to compare reception. The 6.6 mm holes are 19 mm apart. Confirm thread, lead and bend clearances. Keep metal terminals insulated and avoid tension on the tiny sockets.
5. Start on USB only. **Leave BAT unconnected**. The [XIAO power circuit](https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/) includes lithium charging. Never attach loose AAAs to those pads. For walking tests use an existing USB power bank and a short lead. Check for automatic shutdown during pauses. Secure the insulated board stack in the lower bay with foam tape, leaving the port accessible through the open notch. Tape the sides shut only after testing.
6. This prototype deliberately skips the laser, IMU, haptic actuator, AAA converter and sleep. The upper button tests reach and hold using the Wio indicator. It cannot turn on a laser. The indicator on the module may be hidden in the closed case. Test with the lid off first.

## Wired test first

These are alternative images for the **XIAO only**. Uploading replaces factory Meshtastic firmware. Back up any setup you want to retain. Leave the T-Beam firmware untouched. Run from hardware/xiao-panel with PlatformIO installed. Use the correct port if multiple boards are attached. To enter download mode, hold BOOT while tapping RESET and then release BOOT.

```sh
pio run -e wired -t upload
```

Open a throwaway slide deck around slide 5. Green sends Page Down, red sends Page Up, yellow only lights the indicator. Confirm ten alternating pairs, no repeats over a two-second hold and no cue on initial simultaneous presses. Each new event needs a 20 ms stable press and a 20 ms released interval. This build does not initialise the LoRa radio. It sends keyboard events only to the attached computer.

## Optional wireless test

The other image uses the repository's Clikka numeric pairing and authenticated one-way broadcast protocol. It omits local keyboard output to avoid duplicated cues. It targets a T-Beam Supreme SX1262 running the corresponding **Clikka RX** firmware with LoRa pairing and an appropriate presentation output configured. Stock Meshtastic and other protocols will not receive these cues. This build selects the standard SF7 group preset. Use a test receiver profile because pairing can change the shared preset. If the existing group uses long range, finish the wired test first and preserve its settings.

Use a permitted RF test setup. Review the [Australian test notes](../series-a/AUSTRALIA.md) and the [LIPD licence](https://www.legislation.gov.au/F2025L01047/latest/text) for both ends, including T-Beam pairing replies. This is a prototype, with no compliance or range claim. The XIAO requests 0 dBm conducted at 917.000 MHz, 125 kHz, SF7, CR 4/5, private sync, CRC2. The existing receiver can reply at higher power. Check the actual antennas and installed emissions. Once paired the TX sends beacons, including after restart.

```sh
pio run -e wireless -t upload
pio device monitor -e wireless --baud 115200
```

Use a serial terminal that sends LF or CR on Enter. If needed, reselect the port after USB enumeration.

1. Send `status`. Expect Ready, unpaired on first use. If the board reports an error stop and check the mezzanine connection and SKU. Radio mapping uses SCK 7, MISO 8, MOSI 9, NSS 41, DIO1 39, reset 42, busy 40 and RX enable 38. [Seeed module documentation](https://files.seeedstudio.com/products/SenseCAP/Wio_SX1262/Wio-SX1262_Module_Datasheet.pdf) describes DIO2 switching and DIO3 TCXO power. The build uses 1.8 V.
2. Send `pair` and on the T-Beam hold BOOT for three seconds and release. During pairing, clicks are paused. Wait for six digits on each. Only when they match, type the six digits from the receiver into the XIAO terminal including leading zeroes and press Enter. Hold receiver BOOT for one second and release to confirm. If different send `exit` and tap receiver BOOT to cancel. Never approve mismatched codes.
3. Wait for Paired on both. Exit the receiver first with a short BOOT tap, then send `exit` to the XIAO. Wait for **XIAO panel** on the receiver before testing. A first packet establishes the baseline and does not fire a cue. The TX emits a beacon on exit, on paired startup and roughly every 11 idle seconds.
4. Check both directions, reboot and reconnect, then 50 alternating taps about a second apart. Log missed or duplicate actions. A local light confirms a physical press only. There is no per-cue acknowledgement. One pending event is buffered while sending. Very rapid additional taps can be dropped. Check near the receiver before comparing grips and range with your M5.
5. For the wireless walk test move only the XIAO to USB power bank power. Pairing persists in NVS. Wait for the name again. Avoid erasing storage or writing merged factory images over saved pairing data.

Software-only checks cover compilation of both environments, key timing and the shared protocol host tests. The switch bodies, tray and two different panel layouts were checked with approximate solid envelopes. Cable routing, printed fit, solder tabs, USB enumeration, radio operation and the physical receiver link are unverified.
