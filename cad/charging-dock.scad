// Clikka M5 charging dock - MIT. Millimetres. Fit prototype.
// X = width, +Y = rear, +Z = up. The device stands on the floor at floor_z.

/* [View] */
part = "dock"; // [dock,kit,key,spacer,coupon,usb-test,assembly,section]
bays = 2; // [1:2]
show_device = false; // Transparent envelope in F5 assembly preview.

/* [M5 lower body - measured stations above the bottom] */
device_w = 52.2; // Width used in the successful arrow-tab fit test.
bottom_d = 21.5;
middle_h = 10.5;
middle_d = 25.4;
full_h = 21.9;
device_d = 26.3;
rear_inset = 1; // Rear setback at the foot. Zero gives a flush back.
rear_inset_h = 10; // Rear face returns to its full depth here.
lower_body_h = 29.5; // Rim level with the spring tips.
device_h = 82; // Nominal, for preview only.
corner_r = 4; // Assumed plan radius.
clearance = 0.35; // Per side, before the entry flare.
depth_trim = 0.2; // Total front-to-back reduction, shared by both faces.
pocket_depth = 29.5; // Floor to rim. Arrow points remain at 27 mm.
lead_in = 1.5; // 45 degree flare at the rim.

/* [Flexible side fingers] */
spring_enabled = true;
spring_arrow = 1.5; // Inward projection from the entry edge.
spring_ramp = 2.5; // Height of each slope above and below the point.
spring_thickness = 1.8;
spring_width = 11.5;

/* [Body] */
wall = 6;
side_trim = 1; // Reduction at each outside width face.
floor_z = 47; // Space below the pocket for the plug, boot and cable bend.
outer_r = 4;
base_scale = 1.25;

/* [USB-C socket and universal well] */
port_x = 0; // Width centred until measured.
port_from_back = 14.3; // From the full-depth rear face, not the inset foot.
socket_w = 16; // Largest supported moulded body.
socket_d = 10;
socket_h = 24; // Body plus spacers. Allow at least 2 mm for a spacer.
boot_max = 6.5;
plug_clearance = 0.2; // Per side around the moulded plug body.
tip_clearance = 0.5; // Per side around the USB-C metal shell.
metal_w = 8.4;
metal_d = 2.6;
metal_h = 6.5;
plug_protrusion = 5.8; // Maximum metal above the pocket floor.
shroud_margin = 1; // Per side beyond the largest moulded body.
shroud_inset = 0.8; // Recess below the stepped USB-C opening.

/* [Example cable - changing these does not resize the dock or kit] */
plug_w = 12;
plug_d = 7;
plug_body_h = 16; // Metal shoulder to the flat ledge around the boot.
boot_d = 5; // Widest diameter below the overmould.
boot_h = 4; // Straight strain relief before the cable can bend.
cable_d = 4;
cable_bend_r = 10; // Centreline radius.

/* [Slide-in plug retaining key - one per bay] */
key_t = 3.6;
key_clearance = 0.25; // Each side of the track and vertical play under plug.
detent = 0.45; // Each arm moves inward this far during insertion.
spacer_h = 8; // Standalone custom spacer. The kit contains five sizes.

/* [Rear cable channel and hold-down tabs] */
cable_slot_w = 12;
cable_slot_h = 14; // Arch apex before rounding.
cable_roof_r = 0.8;
tab_t = 3;
tab_w = 3.2;
tab_root_flare = 1;
tab_overlap = 0.5;
tab_clearance = 0.4;

/* [Hidden] */
include <lib/dock-geometry.scad>
