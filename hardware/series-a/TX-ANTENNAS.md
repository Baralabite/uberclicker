# Clikka A2 · external antennas for TX and RX

Both A2 cases fit the A1 carrier PCBs. Use **two external antennas per device**. With keys facing you and USB down, the blue-marked 2.4 GHz stub is on the left and LoRa on the right. Read the recessed frequency markings when looking directly at the nose. Match both leads to the delivered Wio-S3 100020327 legends per [Seeed figures 1–2 and §6.2](https://files.seeedstudio.com/wiki/SenseCAP/Wio-S3/Wio-S3_Module_Datasheet_V1.0.pdf). The test firmware does not transmit.

| Wio-S3 socket | External antenna | TX centre X | RX centre X |
|---|---|---:|---:|
| 2.4 GHz, upper left | [RF Solutions ANT-24G-S18-SMAM](https://www.rfsolutions.co.uk/content/download-files/ANT-24G-S18-DATASHEET.pdf), 18 mm, Wi-Fi and Bluetooth LE | 7.8 mm | 12 mm |
| 868/915 MHz, lower right | [TE ANT-915-NUB-SMA](https://www.te.com/en/product-ANT-915-NUB-SMA.html), 17.7 mm, LoRa | 28.2 mm | 42 mm |

Each antenna has a standard male SMA. Each requires its own 50 Ω U.FL-compatible to standard female SMA panel lead. Use two [Taoglas CAB.0243](https://www.taoglas.com/datasheets/CAB.0243.pdf) or verified equivalents per board. Reject RP-SMA and MHF4. Apply a narrow blue nonmetallic identification mark to the 2.4 GHz antenna base and cable. This is a finishing step. The two antennas are mechanically interchangeable and electrically distinct. Trace both ports before power-up.

Keep the feeds separate. No splitter, adapter between the ports, 5 GHz Wi-Fi or Bluetooth Classic. The [ESP32-S3 shares airtime](https://docs.espressif.com/projects/esp-idf/en/latest/esp32s3/api-guides/coexist.html) between Wi-Fi and BLE. The SX1262 is separate. A Wi-Fi transfer can still affect timing, supply voltage or LoRa sensitivity. Preserve LoRa priority during presentations. Defer background scans, large transfers and haptic pulses around cue and pairing windows until tested.

## Fit and inspection

1. Reference the upper-left PCB corner, with positive Y towards USB and PCB top at Z0. TX axes are 20.4 mm apart at Y −12 and Z −9.5. RX axes are 30 mm apart at Y −4 and Z −7.8. The 6.6 mm holes go through 2 mm of plastic. Hold the backs during tightening so leads cannot twist. Verify lock washers, thread engagement, nut access and panel strength on samples.
2. The CAD checks use a 6.35 mm barrel, 10.7 mm shoulder, 4 mm tail, 11 × 23 mm outer gauge and a flat washer seat on each hole. The shoulder allowance behind the inside wall is 7.5 mm on TX and 5 mm on RX. Keep the receiver OLED fixing heads within 4.4 × 4.4 × 2 mm below the board. The optical review variant has a centred 6 mm aperture and recessed barrel. Check alignment, vignetting and optical safety separately.
3. Feed the 2.4 GHz cable around the left PCB edge, LoRa around the right. Trial-fit before fastening. Keep the 1.13 mm coax above the specified minimum bend radius of 6.8 mm for CAB.0243. Avoid the battery door, motor, keys and OLED tail. Do not fold surplus cable. The 150 mm leads are samples for routing. Have the shop quote shorter lengths after fitting. Confirm socket load, clearances, mating height, loss and strain relief. Flexible runs and mated plugs have yet to be tested.
4. Keep both stubs clear of fingers. Compare grips and antenna detuning on the finished unit. Repeat radio tests on RX near the host and with OLED updates and USB traffic. Check RX LDO temperature and available USB current before enabling Wi-Fi.

## Demonstrate reception before release

The bench firmware remains RF silent. Use a controlled RF setup with appropriate limits and test firmware. Fit correct loads before powering either radio. Agree the required venue distance, orientation and interference conditions before claiming a range.

- Compare the short SMA stub against a known-good 915 MHz whip, and the 18 mm Wi-Fi stub against a larger 2.4 GHz reference. Fix the peer, power, channel, packet size and antenna orientation. Measure antenna match in the finished unit and check inter-port isolation. Select by received packets and link margin in the weakest grip, not peak gain.
- At the intended range, test left and right hands, thumb on each key, body blocking, horizontal and upright, cells fresh and near cutoff, USB connected and disconnected. Repeat with and without the optional optic if supplied. Compare single-radio and simultaneous traffic. Include busy Wi-Fi and BLE reconnects.
- Measure **handset receive** separately. Have the T-Beam send numbered test frames and log gaps, RSSI and SNR on the clicker. Then reverse the link and log missed, duplicate and late cues at the T-Beam. Ordinary broadcast cues have no per-cue return packet. Test Wi-Fi downlink on channels 1, 6 and 11, and BLE notifications from a connected peer. Record loss, latency and disconnects.
- Suggested engineering targets, pending a venue specification, are zero missed or duplicate actions in 1,000 button events per worst-case setup, no disconnects over 30 minutes of mixed use and at least 10 dB of additional measured attenuation before link failure on each receive path. Measure margin by reducing the peer's effective signal at a fixed geometry. Record latency against the selected spreading factor. A pass is a sample, not a reliability guarantee.
- Scope 3V3 at U1 under mixed traffic, haptics and low cells. Require 3.0–3.6 V, no reset or thermal fault. Finally retest the chosen mounting in the closed case and include both bands and concurrent emissions in the Australian lab plan.
