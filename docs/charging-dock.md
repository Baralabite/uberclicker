# Screwless M5 charging dock

**Face the screen toward the recessed FRONT label.** A triangle on the rim
points to the front of each bay. The cables leave through the opposite face.

The [fit coupon](../cad/exports/fit-coupon.stl), both desktop docks and the
[1U rack tray](../cad/rack-1u/README.md#m5-quick-release-dock) share the
tested M5 width, depth, USB position and arrow contact dimensions. The rim
now meets the tops of the tabs, 29.5 mm above the pocket floor. The coupon
is still 31 mm tall overall. We’ve printed and verified both dock sizes and
the rack tray. Check the plug fit and charging with your own cable and M5.

Use the [USB test block](../cad/exports/usb-test.stl) with one
[cable kit](../cad/exports/cable-kit.stl) to check a cable separately.

![Two-bay dock with the cable tips installed](../cad/previews/dock-concept-2-bay.png)

## Full dock body fit

The [OpenSCAD model](../cad/charging-dock.scad) uses the corrected measurements
below. Each pair of neighbouring outlines is joined separately. The rear face
steps in by 1 mm at the bottom and tapers to the full rear plane at 10 mm.
The front face follows the measured total depths. Set `rear_inset=0` for a flat back.
The 29.5 mm pocket follows the measured taper, with the last 1.5 mm flared for
entry. The depth stays at 26.3 mm above the last measured station. The pocket has
0.25 mm clearance on each of the front and rear faces before the flare.

| Height above the floor | Measured depth | Pocket depth front to back |
| --- | --- | --- |
| 0 mm | 21.5 mm | 22.0 mm |
| 10 mm | 25.21 mm (interpolated) | 25.71 mm |
| 10.5 mm | 25.4 mm | 25.9 mm |
| 21.9 mm | 26.3 mm | 26.8 mm |
| 28 mm | 26.3 mm (assumed) | 26.8 mm |
| 29.5 mm | 26.3 mm (assumed) | 29.8 mm with entry flare |

The **52.2 mm** case width and 0.35 mm clearance per side give a 52.9 mm
opening before the flare. The corner radius is assumed to be 4 mm. X runs
left to right, +Y toward the rear cable exits and +Z up. The USB centre is
on the width centreline **14.3 mm from the full-depth rear face**
(`port_y=-1.15`), or 13.3 mm from the inset foot.

Each bay has two 11.5 mm wide, 1.8 mm thick spring fingers. Their inward
points are 27 mm above the floor, 50.1 mm apart when unloaded. Each point
projects 1.5 mm with a 2.5 mm ramp above and below it. The two-bay divider
has independent relief slots so both pairs can move at once. Adjust
`spring_arrow` and `spring_ramp` in the shared model to change the grip.

## Fit a cable without screws

![Cutaway with plug, light green spacer, dark green sliding key and orange cable](../cad/previews/usb-section.png)

The floor locates the USB-C shell and stops the moulded body. A stack of slotted
spacers and a rear sliding key support the other end of the body. The key has
two sprung arms with ramps that engage recesses in the track. The device rests
on the pocket floor. The key and spacers can come out when you change cables.

The standard kit targets straight plugs about **10–16 mm wide, 4–10 mm deep
and 8.5–22 mm long**, with a flat shoulder around a boot up to 6.5 mm across
and a round cable up to 5 mm. A right-angle plug, a continuous tapered boot
without a shoulder, or a long rigid strain relief may need another design.
Check the exposed metal length, port recess and bend room on the actual cable.
The assumed shell is 8.4 × 2.6 × 6.5 mm, with up to 5.8 mm protruding.
An 18 × 12 mm recess gives the shroud room to seat, leaving 0.7 mm at
the sides and 0.5 mm along the long edges of the opening. Slice at 0.2 mm
for the two bridge steps.
The USB-C shell opening has 0.5 mm clearance per side, giving a 9.4 × 3.6 mm
opening. The moulded body has 0.2 mm clearance per side in its 16.4 × 10.4 mm
well. If a narrow body rocks, add equal removable packing on opposite faces
of the insulated body until it slides centrally in the well. Keep the metal
and boot clear.

1. Print the [one-bay](../cad/exports/dock-1-bay.stl) or
   [two-bay](../cad/exports/dock-2-bay.stl) body upright and one **cable kit per
   occupied bay** flat. The kit includes the key and 0.5, 1, 2, 4 and 8 mm
   spacers. Use a material that tolerates flexing for the key. Inspect the
   roughly 22 mm bridge over the track in the slicer and test block. Keep
   support material out of the enclosed track, detents and cable tabs.
2. Measure from where the metal emerges to the flat end of the moulding around
   the boot. Select spacers totalling **24 mm minus that length**, rounding
   down to the nearest 0.5 mm. A 16 mm plug uses the 8 mm piece, a 17 mm
   plug uses 4 + 2 + 1 mm. For an exact stack set `part="spacer"` and
   `spacer_h` to the difference. Allow for the key's 0.25 mm axial play.
3. With the dock inverted and cable disconnected, feed the plug up from the
   underside. Slide the spacers sideways around the lead, thickest first, and
   press them into the well against the moulding. Keep the cable centred.
4. Slide the key in from the rear, tips first, around the lead until the ramps
   seat. The wide grip stays outside. Check that the tip stays centred under
   light pressure, the key stays engaged and the boot is free.
5. Curve the lead out the back under the two opposing tabs. Check the cable
   bends freely, sits above the table and has enough straight length for its
   boot. The preview assumes a 10 mm centreline radius. For a stiffer cable
   increase `cable_bend_r` and `floor_z` as needed.
6. With power off, lower the M5 gently. Stop if the connector binds or carries
   the device weight. Verify full seating, removal and retention before testing
   charging. To change leads, lift out the unit, disconnect power, free the
   lead from the tabs and pull the key straight back while supporting the plug.

![Rear access to each key and cable channel](../cad/previews/cable-tabs-underside.png)

## Editing and checks

Keep [lib/dock-geometry.scad](../cad/lib/dock-geometry.scad) alongside the
main file in its lib folder. Use `bays=1` or `2` and choose `part` in the
Customizer. `assembly` shows the hardware, `section` cuts through one bay,
and `show_device` adds a translucent envelope in F5. The other options export
printable parts. Example cable dimensions change the preview and fit checks.
The common well and kit use `socket_w`, `socket_d`, `socket_h` and `boot_max`.
Changing those requires regenerating the mating parts.

Run `python3 cad/build.py` to rebuild [exports](../cad/exports/) and
[previews](../cad/previews/). The [report](../cad/exports/validation.json)
covers mesh topology, print orientation, parameter limits and modelled overlaps.
It cannot verify bridge quality, spring force, print tolerances or electrical contact.
