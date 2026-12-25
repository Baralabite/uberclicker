# Clikka A2 assembly on A1 boards · Australian handheld and receiver

**Engineering review only.** Two routed four-layer boards, printable fit samples and independent bench firmware. No boards have been fabricated or tested. No supplier has accepted the designs. No regulatory marking is authorised by these files.

![Proposed Clikka handheld and OLED receiver with SMA stubs](case/pair.png)

The preview uses the CAD geometry with illustrative paint fills and OLED content. Its antennas are simplified envelopes. The stock print set has a solid nose, a finger-release door and an overhanging USB-C socket. Use matched A2 shell halves with the A1 boards.

| | Handheld TX | Desktop RX |
|---|---|---|
| Body excluding controls and SMA | 44 × 122 × 27.5 mm | 62 × 92 × 28.5 mm |
| PCB | 36 × 106 × 1.6 mm | 54 × 84 × 1.6 mm |
| Power | Two loose series AAA cells, alkaline or matched externally charged NiMH | USB-C, no battery |
| Controls | Recessed motion / optional laser, proud 18 mm Next, 11 mm Back | Menu and Select |
| Feedback | Green indicator, closed-loop LRA, six-axis IMU while holding the top button | 1.3-inch SSD1306 OLED |
| Board files | [KiCad](tx/tx.kicad_pro) · [Schematic](tx/schematic.pdf) · [Placement drawing](tx/assembly.svg) | [KiCad](rx/rx.kicad_pro) · [Schematic](rx/schematic.pdf) · [Placement drawing](rx/assembly.svg) |

Both use the [Seeed Wio-S3 with two IPEX connectors](https://wiki.seeedstudio.com/wio-s3_wireless_module_introduction/), part **100020327**. It integrates an ESP32-S3R8, SX1262, 16 MB flash and 8 MB PSRAM. The module keeps RF matching and antenna connectors off the carrier. Both units have direct full-speed USB, with no serial bridge or GPS. The first spin omits a buzzer, e-paper and RGB to keep the handheld simple. The green LED can indicate a local event only. In normal Clikka operation the receiver does not acknowledge each cue.

Both devices have [two external SMA antennas](TX-ANTENNAS.md). Omit D3 and R11 on RX despite the shared A1 design files. Follow the A2 placement lists. Only TX needs a separate 2 × 7 mm light pipe. The TX fixture enters light sleep after two idle minutes on batteries. See [sleep behaviour](ENGINEERING.md#tx-light-sleep).

## Two handheld options, one PCB

| Build | J4 on TX | Rear case | Upper control |
|---|---|---|---|
| Standard | No module or wires | [Solid nose](case/print/tx-rear.stl), no optical cradle | [Motion cursor](case/print/tx-motion.stl) |
| Optical option | Two-wire regulated module after optical qualification | [Aperture and cradle](case/optics-review/tx-rear-aperture.stl) | [Laser symbol](case/optics-review/tx-laser.stl) |

Use the same TX Gerbers and 53 SMD placements for both. The standard unit has no light source. A completed PCBA can be used for either SKU without changing any surface-mount part. Both SMA holes remain in both shells. The IMU operates only during a physical hold, even with the laser inhibited. The fixture firmware keeps the laser inhibited on both.

![Standard shell on the left, laser option on the right](case/noses.png)

## Start here

The first build is one standard TX using an existing T-Beam Supreme. See the [TX audit and cost plan](PROTOTYPE.md) and [single-unit quote brief](TX-QUOTE.md).

1. Print the [fit set](case/print) before authorising boards. Check cap reach, gloves, accidental activation, cable clearance and antenna feel in each hand. [Assembly details](MECHANICAL.md) include the manual parts and premium finish.
2. Review [the electrical design](ENGINEERING.md), particularly the optical interlock, regulator limits and cable pinout. The [bench source](bench/src/main.cpp) holds the beam off. It tests wired local keys and peripherals, and does not transmit.
3. Use the [quote brief](RFQ.md) for a sample run. Each board folder includes the Gerbers, drills, top-side placement file, grouped assembly BOM and review drawings. The [supplier and release plan](AUSTRALIA.md) explains what remains before commercial supply.

## How to change and verify the boards

KiCad 10 is the editing and checking environment. The [scripted placement and route definitions](layout.py) are the source of the generated geometry. For example, change a switch location in the controls function and its matching coordinates in the [OpenSCAD model](case/clikka.scad). The power loops and short native USB pair have explicit routes. This makes individual edits reviewable in text and automates rechecking. For a future dense revision, [Freerouting](https://github.com/freerouting/freerouting) supports command-line DSN input and SES output. Lock power, USB and RF constraints first. Freerouting was not used to lay out this revision.

Work on a copy. Regeneration overwrites both KiCad projects, drawings and reports. Preserve any manual KiCad edits separately. With KiCad CLI 10.0.9, Python 3.12, OpenSCAD with Manifold and PlatformIO 6.1.19 available, run from this directory.

```sh
uv run --with sexpdata==1.0.2 python release.py
uv run --with shapely python check_fab.py
uv run --with trimesh==5.2.6 --with scipy --with manifold3d python case/export.py
pio run -d bench
```

The [KiCad CLI](https://docs.kicad.org/10.0/en/cli/cli.html) refills planes and exports manufacturing data. The builder checks ERC, DRC, PCB-to-schematic parity, pin assignments, placement positions, via drills against SMD lands and 4,096 six-step idealised interlock sequences. It does not simulate analogue circuits or transients. The schematic and PCB share a source table, so agreement cannot establish a correct part pinout. Pin names and customised footprints are bundled. The two projects use separate local symbol tables.

The [case report](case/checks.json) covers solid count and selected envelope intersections. No physical tolerances have been measured. The firmware build is separate from the existing Clikka targets, which remain unchanged.
