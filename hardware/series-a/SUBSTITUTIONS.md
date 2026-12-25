# Clikka A1 TX • sourcing options

Use the lowest delivered cost that meets the requested schedule. Quote from [the baseline BOM](tx/assembly-bom.csv). This table covers all 53 placements and only applies to the handheld. It is a sourcing guide, not a second BOM. Provide the actual manufacturer, full part number, cost, lead time and any minimum buy for each proposed change. Keep the designators and positions unchanged.

## Equivalent parts allowed in the base quote

Use traceable, new, lead-free components with the same land pattern and compatible reflow limits. Stay within the original component height. Prefer stocked house parts for the passives. Match the original temperature range or better.

| Reference | Qty | Allowed option |
|---|---:|---|
| R1–R21 | 21 | Same resistance as each BOM line. 0603 imperial, ±1% or tighter, ≥100 mW, ≥50 V, absolute TCR ≤100 ppm/K. Match R3 and R4 to each other, and R5 and R6 to each other. |
| C1, C7, C10–C14 | 7 | 100 nF, 0603, X7R, ≥50 V, ±10% or tighter |
| C3, C8, C9 | 3 | 1 µF, 0603, X7R, ≥10 V, ±10% or tighter |
| C2, C4–C6 | 4 | 10 µF, 0805, X5R or X7R, ≥10 V, ±10% or tighter |
| SW1–SW3 | 3 | [Omron B3U-1000PM](https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3u.pdf) small reel. Use the same part for all three. Avoid the -B boss variant. |
| U2 | 1 | [TI TPS63001DRCT](https://www.ti.com/product/TPS63001/part-details/TPS63001DRCT) small reel, fixed 3.3 V, DRC-10 |
| U5 | 1 | [TI SN74LVC1G17DBVT](https://www.ti.com/product/SN74LVC1G17/part-details/SN74LVC1G17DBVT) small reel, DBV-5 |
| U6 | 1 | [TI SN74LVC1G74DCUT](https://www.ti.com/product/SN74LVC1G74/part-details/SN74LVC1G74DCUT) small reel, DCU-8 |

For MLCCs supply a manufacturer curve showing effective capacitance at 3.3 V at least as high as the baseline at the same bias. If unavailable, quote the baseline or flag the alternative for review. Check regulator output capacitance as a bank. Do not assume all 10 µF parts of the same size retain the same capacitance.

## Alternatives requiring engineering review

Proposals are welcome for any item. Price these 12 placements as drawn first, with substitute offers on separate lines. Wait for review before any change.

| Reference | Check before accepting a change |
|---|---|
| U1 | ESP32-S3 native USB and SX1262, two IPEX ports, land map including exposed pad, flash and PSRAM, GPIO map, RF control, boot behaviour, antenna and compliance evidence |
| J1 | Pad and slot map, both USB orientations, 1.00 mm overhang, panel support, 3D plug fit and case opening |
| F1, L1, Q1 | Fuse time-current curve and resistance, inductance under peak current, saturation, DCR, MOSFET pin order, body diode and low-voltage on-resistance. Check startup and battery sag. |
| D1, D2, D3 | USB clamp polarity, capacitance and ESD ratings, indicator colour, forward voltage and light-pipe alignment |
| Q2, Q3 | Pin order, gain or gate threshold and leakage. Repeat USB detection and optical inhibit tests with a dummy load. |
| U3, U4 | Pinout, logic levels, driver support, haptic calibration, IMU axis orientation, stencil and shutdown current |

If a change affects the PCB, firmware, enclosure or compliance evidence, identify it explicitly. Recheck the affected design and first article before release. No purchasing or assembly is authorised by this list.
