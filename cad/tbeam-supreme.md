# CLIKKA RX snap-fit case

For the LILYGO T-Beam S3 Supreme V3.0 with its clear carrier. Four catches hold the lid in place. The case needs no screws, inserts or tools.

![Black CLIKKA RX case with white lettering and three white buttons](../website/dist/assets/hardware/case.webp)

## Choose a print

Already have the snap-fit base? You can reuse it with the [tighter two-colour lid](exports/tbeam-lid.3mf). The four catches allow 0.1 mm of vertical play in the model, down from 0.3 mm. The smaller lid bevel narrows the visible seam to 0.5 mm. The screen surround extends 4.3 mm below the inside face of the lid.

- [Complete case](exports/tbeam-supreme.3mf) includes the black base, two-colour lid and three white buttons. The project uses the Anycubic Kobra 3 Max profile and 0.20 mm layers. Check the printer and filament assignments before slicing.
- [Base and lid](exports/tbeam-base-and-lid.3mf) lets you reuse your buttons. You can also print just the [base](exports/tbeam-base.3mf) or [two-colour lid](exports/tbeam-lid.3mf).
- [Full-depth USB-C base and lid](exports/tbeam-full-depth-usb.3mf) gives the plug housing an extra 0.5 mm of travel. Choose this pair for the rack cable or if your plug stops against the inner lip before it seats. Reuse your buttons or print [three copies of the button](exports/tbeam-key.stl).

The standard USB-C opening measures 9.2 × 3.1 mm inside a 12.9 × 7.9 mm recess. Check the plug housing against the recess before printing either version.

## Print the buttons and lettering

Print the lid face down. Assign black PLA to the base and lid shell. Use white PLA for the Reset, Power and Boot buttons and the CLIKKA RX lettering. The white inlay sits flush with the face and extends 0.8 mm into the lid, four layers at 0.20 mm.

For STL imports, load the [lid](exports/tbeam-lid.stl) and [lettering](exports/tbeam-lettering.stl) together as parts of one object. Keep their shared origin and check the first layer in the slicer preview. Add the [base](exports/tbeam-base.stl) and three copies of the [button](exports/tbeam-key.stl) as separate objects.

## Assemble

1. Seat the board and clear carrier between the stepped supports. Align the antenna jack and USB-C socket with the openings.
2. Drop one button into each guide with the longer end pointing out. Check that all three move freely.
3. Line up the display window and ports. Press above each of the four catches until the lid snaps closed.
4. Check the buttons and USB-C plug fit. To reopen the case, lift the lid at the grips along the seam.

We’ve printed and verified the case. Check the fit with your own board and cable before printing a batch.

[OpenSCAD source](tbeam-supreme.scad) · [PCB supports](previews/tbeam-supports.png) · [Inside the lid](previews/tbeam-lid-inside.png) · [USB-C opening](previews/tbeam-usb.png)
