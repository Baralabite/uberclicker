# Six-slot 1U radio shelf

Each bay takes an M5 charging dock or a tray for the
[enclosed T-Beam Supreme](../tbeam-supreme.scad). **Grab the M5 by its case
and pull straight out.** The dock and USB lead stay in the rack. Slide the M5
back screen up, USB end first, to reconnect. Only squeeze the front tabs when
changing the tray itself. The T-Beam still travels with its tray.

![Six trays in alternating configurations, viewed from the front](previews/rack.png)

**All rack parts print in plastic**, including the joints, rail mounts and
T-Beam retainers. Assembly uses no screws, rods, nuts, ties, straps or glue.
Bring the existing rack, radios in their cases, USB leads and power supply.
The T-Beam case shown in the preview is the existing assembled device.

We’ve printed and verified the rack parts. **The rack has no rated load capacity.**
Check the mounts against your rails before printing the full chassis.
They fit bare square holes only.

## Depth and load

The chassis measures **116 mm** from the front of the ears to the back of
the beam. The 12 mm ears leave **104 mm behind the rail face**. This depth
keeps both tray pulls within the 25 mm front projection of the M5 body.
Allow additional room for antennas, knobs, USB cable routing and door clearance.

The T-Beam case now starts 20 mm ahead of the ears. Its back sits 90.6 mm
from the ear front. The charging tray ends at 96 mm, with 2 mm before the
18 mm rear beam. The straight cable passes through that beam. The model
allows 18 mm of plug beyond the case and a 12 mm straight boot. The boot
extends **4.6 mm beyond the chassis**. Keep the lead straight through the boot
and allow its bend radius and service slack behind it. The rear opening
clears a 16 × 10 mm passage centred 0.65 mm below the plug axis. The case opening itself
is smaller, as described under [T-Beam tray](#t-beam-tray).

The side ribs extend to 84 mm from the front. The chassis print layout has
about 36% less solid model volume than the earlier 170 mm design. The table
estimates static bending moment at the rail face from the STL volumes and
front-to-back centres of volume. It assumes 1.27 g/cm³ PETG, an average
50% material fraction including walls and skins, and 200 g per radio acting
at its body midpoint. It excludes cable force, antennas, shocks and handling.

| Load | Earlier 170 mm frame | Current 116 mm frame |
| --- | ---: | ---: |
| Six M5s | 0.85 N·m | 0.39 N·m |
| Three of each | 1.11 N·m | 0.45 N·m |
| Six T-Beams | 1.38 N·m | 0.51 N·m |

These estimates describe the applied load. They cannot establish strength,
creep resistance or a safe working load.

## Test the rail fit first

Print the [12 mm ear sample](exports/ear-test.stl) and [mount set](exports/mounts.stl).
Use the sample in place of a full ear to test three pins and a tapered
wedge as described under [Attach to the rack](#attach-to-the-rack).
The default geometry assumes [9.5 mm square openings](https://www.rittal.com/gr-en/products/PG20231215SCH101/PG20231512SCH301/PRO70850?variantId=2094400)
in **2 mm thick rails**. Measure both. You need access behind the mounting
face and room above it to insert the roughly 42 mm wedge.

Set `rail_hole` and `rail_t` in [rack.scad](rack.scad) to match the rail.
Re-export the sample, mounts and chassis together. `pin_gap` controls lateral
fit. The matching 1:25 tapers are designed to take up front-to-back play.
Test at `wedge_adjust=0` first. If the pins bind, check the three dot markings,
orientation and rail measurements. If the wedge alone needs tuning, reprint
only the [wedge pair](exports/wedges.stl) using `part="wedges"`. Increase
`wedge_adjust` in 0.05 mm steps for a loose fit or decrease it for a tight
fit. Use the same setting for the final print. Stop if a wedge needs force,
sticks above the rack unit or leaves the ear rocking.

## Print on the Anycubic Kobra 3 Max

Print **one [Kobra plate STL](exports/kobra-plate.stl)** at 100% scale, centred
and flat. It includes both chassis halves, four H-shaped keys, six mounting
pins and two tapered wedges. The 14 pieces occupy **379.4 × 252 × 43.6 mm**,
leaving at least 20 mm at each side and 84 mm front and back on the
[420 × 420 mm bed](https://help.anycubic.com/en/fdm-3d-printer/kobra-3-max/quick-start-guide).
Check the slicer's brim and purge area before printing. Trays print separately.

![Two frame halves with the joint keys at left and mounting parts at right](previews/kobra-plate.png)

For individual jobs print the [left half](exports/half-left.stl) and
[right half](exports/half-right.stl), one [key set](exports/keys.stl)
and one [mount set](exports/mounts.stl). The left half is 244.7 mm wide
including its tongues, the right half 241.3 mm. Both are 116 mm deep and
43.6 mm high. Use the updated parts together. The 170 mm chassis, trays, keys and rail
mounts are incompatible with the shorter design.

For a smaller printer use one [left frame](exports/frame-left.stl), four
[middle frames](exports/frame.stl), one [right frame](exports/frame-right.stl),
**five key sets** and one mount set. The largest frame is 98.7 × 116 × 43.6 mm.
Each extra seam adds flexibility. Test the assembled structure before loading.

## Trays for either chassis

| Part | Quantity | Print size in mm |
| --- | ---: | --- |
| [M5 charging tray](exports/tray-m5.stl) | One per M5 | 66.2 × 106 × 39.5 |
| [M5 rack key](exports/m5-key.stl) | One per M5 | Short retaining key |
| [Desktop cable kit](../exports/cable-kit.stl) | One per M5 | Five shared spacers |
| [T-Beam tray](exports/tray-tbeam.stl) | One per enclosed T-Beam | 66.2 × 121 × 8 |
| [T-Beam clip](exports/case-clip.stl) | One per T-Beam tray | 52.3 × 41.7 × 5.2 |

Print all parts in their exported orientation. Keep the holes and slide paths
clear. Inspect the 23.5 mm rear bridge, 16.4 mm M5 plug well roof and short
lips of the pocket. Use a material that tolerates flexing for the clips and
trays. The default running clearance is 0.3 mm. Start with one middle frame
and tray if you want to tune `slide_gap` or `snap` before a long print.

![M5 pocket and T-Beam clip with the radios removed](previews/tray-fit.png)

## Join the chassis

![Two separated bays showing where the printed keys drop in](previews/joint.png)

1. With the ears at the outer front corners, align the two tall tongues
   and the two lower ridges on the left with their matching recesses on
   the right. Slide the halves together horizontally until the seam closes.
   The lower ridges carry vertical shear below the key sockets.
2. Drop the three narrow H keys into the front, middle and third sockets,
   then the wide key into the rear beam. The broad shoulders engage both
   sides of the split. Press each key just below the top. Repeat at every
   seam for the six-piece version. `join_gap` sets the per-face allowance,
   initially 0.2 mm.
3. Check that the joint stays flat under a gentle pull. The body spans
   438 mm, with a 482.6 × 43.6 mm face. Rail hole columns are 465.1 mm
   apart with 15.875 mm pitch within the unit. See the
   [EIA rail drawing](https://www.cec.co.jp/files/download/rack_Doubleprorack2001.pdf#page=44).

## Attach to the rack

![Rear view of sample ear, grey rack rail, green pins and partially inserted gold wedge](previews/mount.png)

1. Support the empty chassis throughout installation. Align each ear with
   three open square holes in one rack unit.
2. Insert the printed pins from the front, flat wide heads facing you.
   **Dots face up. One dot goes at the bottom, two in the middle, three at
   the top.** The eyes widen from bottom to top to match the wedge.
3. From behind each rail, lower a wedge narrow end first through all three
   eyes. Keep its flat side against the metal rail and the projecting head
   pointing away from the rail. Seat it by hand. Check the lower eye has
   engaged and the head sits on the top pin within 1U. Never hammer it in.
4. Check for play before loading. Test low over a support with dummy loads,
   checking for movement, cracking, permanent bending or sag over time.
   Do not suspend equipment over people or valuables using unverified
   printed mounts. The keys and wedges depend on gravity. Keep the rack
   upright and stationary. Unload and support it before lifting the wedges
   and withdrawing the pins.

## M5 quick-release dock

![M5 partly withdrawn with the USB plug and tray still seated](previews/m5-pull.png)

Lay the M5 **flat on its back, screen up**, with the USB end toward the rear.
The level bed supports the back from the front of the tray to the inset foot.
The 29.5 mm receiver uses the [desktop dock](../../docs/charging-dock.md)
profile with a 52.2 mm case width and 0.25 mm nominal face clearance.
Two upright spring arms have 1.5 mm inward points bevelled along the slide
path. The unloaded points are 50.1 mm apart, 27 mm from the stop.

The port centre is 14.3 mm above the bed. The USB tip projects up to
5.8 mm, leaving 23.7 mm of guided travel before contact. The body projects
25 mm beyond the front, plus the antenna and knob. Check door clearance.

1. Try the radio without a cable. Check for button, belt clip or screen
   interference. The case should slide freely up to the end stop.
2. With power disconnected, feed the USB-C end through the rear window.
   Push the plug into the back of the loose tray's raised block until the
   shoulder seats and the metal tip projects toward the rack front.
3. Fit the desktop kit's slotted spacers around the lead behind the plug.
   Use **24 mm minus the length of the moulded plug body**, rounding down
   to the nearest 0.5 mm. A 16 mm body takes the 8 mm spacer. See the
   [cable fit limits](../../docs/charging-dock.md#fit-a-cable-without-screws)
   for compatible boots, shoulder shapes and centring smaller plugs.
4. Push the shorter rack fork down through the top slot, prongs first, until it seats
   around the cable behind the spacers. Check that the plug stays centred
   under light pressure. The fork must clear the adjacent rack unit.
5. Slide the empty dock into the frame until both catches engage. Give the
   tray a light pull to check retention. Route the cable straight out the
   rear window to your supply. Leave slack for servicing and keep tension
   off the plug.
6. Test the M5 with power off first. Keep the case flat on the bed and
   push straight back. Stop if the connector binds or prevents the body
   reaching the stop. Pull the case forward without lifting or pulling on
   the antenna. Once the fit is right, connect power and check charging.

The side springs and USB connection retain the M5 during use. Secure
or remove the radios before moving the rack. To service the dock, remove the
M5, disconnect power, free the lead, squeeze both tray tabs and draw the tray
out. Lift the fork to release the cable.

## T-Beam tray

![M5 and T-Beam in their respective trays](previews/trays.png)

The snap-fit case measures 46.6 × 110.6 × 38.1 mm.
The 3.7 mm seat brings the stack to **41.8 mm**. Verify the assembled
height. Use the [full-depth USB case](../exports/tbeam-full-depth-usb.3mf)
for the example 12 × 7 mm USB moulding. It passes through a 12.9 × 7.9 mm
opening to reach the jack 2.65 mm behind the case face. The standard case
has a lip that stops the moulding 0.5 mm earlier.

Seat the case screen up, SMA jack forward. Lower the printed clip over the
case near the USB end, between the last button and rear lid catches. Spread its legs slightly, feed both feet through
the tray slots and let them spring inward under the ledges. Confirm the feet
sit flush in the underside recesses and that the clip clears the screen,
buttons and the next rack unit. Use the matching new tray and clip together.

Plug in the USB lead by hand and slide in the tray, leaving enough free
cable for withdrawal. To remove it, disconnect power, squeeze both front
tabs, pull the tray out and unplug by the housing. Spread the clip feet
outward from below to release the radio.

![Independent rear USB routing through the printed beam](previews/rear.png)

## Edit and rebuild

Open [rack.scad](rack.scad) in OpenSCAD. Select `part="kobra-plate"` to
export both halves with their printed connectors. The assembly preview defaults to `split="halves"`.
Select `split="bays"` to see the six individual frames. The `layout` string has one code
per bay from the left. Use `M`, `T` or `-` for an empty slot. Change
`pull_out` to preview pulling an M5 or a complete T-Beam tray. Use
`part="m5-detail"` for the M5 dock or `part="detail"` for the
[T-Beam slide](previews/slide.png). See [joints.scad](joints.scad) for the printed connectors. The [M5 insert](m5-dock.scad) shares the
desktop OpenSCAD source and cable kit. Keep the parent CAD folder intact.
Adjust `m5_grip` for front projection and the shared `clearance` and
`depth_trim` in the desktop model for M5 fit.

Run `python3 cad/rack-1u/export.py` from the repository root to regenerate
the rack STLs, previews and [validation report](exports/validation.json).
Run `python3 cad/build.py` for the shared cable kit. Checks cover mesh
topology, Kobra plate bounds, key shoulders, wedge contact at all three pins,
USB passage, tray and clip clearance, both M5 catches, a continuous
40 × 46 mm back contact area and 13 M5 withdrawal
positions with the plug fixed. The M5 body and socket are reference envelopes. Checks do
not measure insertion or latch forces, cable flex, print variation, electrical
contact or load capacity.
