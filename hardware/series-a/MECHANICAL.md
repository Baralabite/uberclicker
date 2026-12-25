# Build the fit samples

Use the A2 front and rear as a matched set on each A1 board. The stock [STLs](case/print) are in millimetres. Print one of each file for a pair, skipping tx-lightpipe.stl if using rod stock. Use the closed TX rear, with J4 empty. A separate [optical lab rear](case/optics-review/tx-rear-aperture.stl) has an opening and cradle for later review. Pair it with the [laser cap](case/optics-review/tx-laser.stl) in place of the motion cap. All other parts remain common. The editable [OpenSCAD source](case/clikka.scad) uses PCB top as Z0, with the origin at the top-left of each PCB. Positive Y points toward USB. The printed back parts are mirrored into the correct physical orientation by the exporter.

## Cases, buttons and battery access

Print the TX front, rear, door, Next, Back and Motion as **six separate opaque pieces**. Each key has a retaining flange, a guided cylindrical cap and an integral stem that operates an Omron B3U-1000P soldered to the PCB. There is 0.30 mm nominal radial clearance per side. Fit the keys from inside the front shell. The switch supplies the return force. Check each stem for preload and each key for free return after closing the shell. Leave clearance unpainted. Paint-fill the recessed icons after printing.

For a local fit check, try PETG with 0.2 mm layers and four walls. Print the door outside face down so the leaf bends in the layer plane. Clear support under the hook and inside the slots. Support the raised ring on the front shell. For a finished small run, request black dyed MJF or SLS PA12 shells and door, a separate contrasting lime Next key and dark side keys. Check the finish process on a sample before ordering multiples. Keep the spring door in nylon. A rigid milled door would need a separate latch design. A full metal body would require fresh RF and ESD tests.

**Changing the batteries** — Push the ribbed catch at the USB end about 1.3 mm towards the antenna and lift that end about 6 mm. Slide the door about 3.5 mm towards USB to free its hooks. Swap both cells together. Seat the hooks first and close the door while holding the tab back, then release and gently tug to verify retention. The four case screws stay in place. The fit check samples 67 poses on each TX shell and checks that an unreleased catch blocks opening. It assumes a prescribed spring deflection. It cannot predict release force or fatigue. Verify the real holder, terminals, hand access and insulation, then cycle a print 200 times and drop-test with cells over a protected surface. Reject binding, cracked roots and accidental release.

**USB-C** — Both boards place the [GCT USB4105](https://gct.co/files/drawings/usb4105.pdf) mating face 1.00 mm beyond the board. This deliberately changes the recommended board-edge location. The two forward shield lands retain 0.70 mm copper-to-edge nominal. The inner lip starts 0.35 mm beyond the PCB, surrounds the 8.94 × 3.31 mm shell with a rounded 10.0 × 4.4 mm opening and ends 0.35 mm beyond the mating face. A wider 16 × 9.5 mm recess clears the plug. The fit check uses a 0.25 mm enlarged rounded nose and a 14 × 8 mm plug-body gauge. Check actual cables, rivets, print shrinkage and both orientations. The metal port remains supported by the board. Require assembly review of panel routing at the overhang.

## TX indicator

D3 is a green LED soldered to the handheld board by the assembler. The opaque front prints with an integral 4.4 mm guide and a 2.2 mm through bore. The receiver uses its OLED alone. Leave RX D3 and R11 empty.

- Preferred insert for a finished sample is a **2 mm diameter × 7 mm clear acrylic rod** cut square from [Polytech Plastics stock](https://polytech-plastics.com.au/product/acrylic-rod-clear/). Smooth the LED-facing end and lightly frost the visible end.
- For an all-printed prototype use [tx-lightpipe.stl](case/print/tx-lightpipe.stl) as a seventh, separate part in clear PETG or translucent resin. Print upright with solid fill and a removable brim. Test the brightness since layer lines scatter light.
- Dry-fit flush with the outer face at Z8.5 mm. The inner end is Z1.5, leaving 0.3 mm above the modelled 1.2 mm LED and solder allowance. Check the actual print and LED before fixing. Ream the bore gently if undersize. Secure at the side with a small amount of plastic-compatible adhesive. Keep the ends clean and never load the LED.

## Parts fitted after reflow

| Quantity per pair | Part and connection | Fit notes |
|---|---|---|
| 2 | [TE/Linx ANT-915-NUB-SMA](https://www.te.com/en/product-ANT-915-NUB-SMA.html) | Standard SMA male, 17.7 mm nominal body. Monopole, sensitive to ground geometry. Measure on final enclosures. |
| 4 | [Taoglas CAB.0243](https://www.taoglas.com/datasheets/CAB.0243.pdf) | Two standard SMA female panel leads per board, 150 mm, 1.13 mm coax. Verify actual fit. |
| 2 | [RF Solutions ANT-24G-S18-SMAM](https://www.rfsolutions.co.uk/content/download-files/ANT-24G-S18-DATASHEET.pdf) | One external Wi-Fi and BLE stub per device. See [antenna placement](TX-ANTENNAS.md). |
| 1 | [BH-421-1A-R open holder](https://www.jameco.com/z/BH-421-1A-R-Jameco-ReliaPro-2x-AAA-Battery-Holder-with-6-Wires_216283.html) | Envelope 52 × 25 × 13 mm. Red to TX J2.2, black to J2.1. Secure to the rear tray with thin insulating adhesive and relieve leads. |
| 1 | [Precision Microdrives C10-100](https://www.precisionmicrodrives.com/datasheets/C10-100%20-%20datasheet-006.pdf) | 10 mm, 175 Hz, 2 Vrms rated. J3.1 OUT− and J3.2 OUT+. Neither lead goes to ground. Bond flat against the left front pocket. |
| 1 | [Adafruit 938 OLED](https://www.adafruit.com/product/938), current I²C revision and short STEMMA QT pigtail | RX J2 from top down is black GND, red 3V3 to VIN, blue SDA, yellow SCL. Check cable continuity first. Use 30.5 × 28 mm hole spacing and insulating spacers. |
| 0 initially | [Laserfuchs 70125641](https://www.laserfuchs.de/en/p/70125641), regulated red 650 nm, nominal 0.4 mW | Candidate only. TX J4.1 positive and J4.2 ground. The brass barrel is positive. The 9 × 20 mm recess requires an insulating sleeve, retention and alignment review. No loose diode or higher-output substitution. |
| 2 sets | Plastic-compatible screws, insulating washers, cable restraints | Cut pipe to actual thickness. Check fit before gluing. No batteries or charger included with board assembly. |

## Assembly order

1. Fit caps from the inside. Flanges bear on the inside face with 0.2 mm nominal free travel above them. Check for sticking, tilt, chatter and unwanted switch preload. Adjust stem height to the actual stack. Check that the raised ring protects the upper control when face down.
2. Mount the receiver OLED above the PCB on four M2 nylon spacers, starting at 4.1 mm. Check the actual display offset and screw head clearance against the window. Use low-profile fixings. The nominal combined screen envelope is 35.6 × 33 × 6.2 mm. J2 is a row of four 2.54 mm pitch solder holes. The keyed plug goes on the OLED. Solder the free wires into J2. Blue goes to U1.2 / GPIO38, mainly via back copper. Yellow goes to U1.3 / GPIO39 on front copper. Confirm cable bend radius beside J2. The mock display is illustrative.
3. Fit the TX light pipe, actuator and battery harness. Keep wires clear of caps and fasteners. Insulate and strain-relieve the rear solder joints. Fit insulation between the pack tray and board. Fit both external SMA leads per device per the antenna guide. Keep Wi-Fi and BLE disabled until controlled bench tests.
4. Test electrical operation first. Place the board between the shell posts. Start with four M2 × 16 mm thread-forming screws into the 1.65 mm pilots on each unit, checking actual penetration and boss strength before tightening. Use brass inserts with resized bosses for frequent servicing. The TX door uses its own printed latch. Confirm cell retention and door operation during drop tests.
5. Check grip with a range of hand sizes, sleeve snagging, connector retention, actuator acoustics, tabletop stability and range with the antenna touching or near a hand. The case scripts check selected nominal solid intersections. They do not model every solder fillet, fastener, antenna cable, connector, tolerance, adhesive or moving part. Measure a sample before commissioning CNC parts.
