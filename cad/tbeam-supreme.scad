// Clikka receiver | LILYGO T-Beam S3 Supreme V3.0 | millimetres
// https://github.com/Xinyuan-LilyGO/LilyGo-LoRa-Series/tree/master/dimensions
// T-BEAM-SUPREME-V3.0.DXF and T-Beam-Supreme.zip (3d_file-1105.stp).
// Datum = centre of PCB underside. OLED left, USB right, switches towards you.
//
// Print base, lid and three copies of key as exported. Fit the stock assembly
// with its clear carrier and antenna jack in place. Drop keys into the three
// open guides, longer ends out, then close with four M2.5 x 20 mm
// pan-head thread-forming screws for plastic. Check pilot fit on your printer.

/* [Display] */
part = "assembly"; // [assembly,exploded,base,lid,key,plate]
show_hardware = true;
engrave = true;

/* [Fit] */
// From the PCB underside to the inside floor. Allow for holder and cell.
battery_depth = 21.5;
// Clearance on each side of the carrier at the locating ribs.
side_gap = 0.45;
// Air above the two acrylic end blocks.
hold_gap = 0.45;
pilot_d = 2.1;
// Sliding allowance on each side of a printed button.
key_gap = 0.25;
// Distance from the inner end of a key to the unpressed switch.
switch_gap = 0.45;

/* [Openings] */
usb_y = 7.48;
usb_z = -1.55;
usb_width = 15;
usb_height = 9;
antenna_y = 9.75;
antenna_z = 3.5;
antenna_d = 15.8;
screen_x = -27.25;
screen_y = -2;
window_w = 33;
window_h = 19;

/* [Hidden] */
$fn = 64;
eps = 0.02;
pcb_half = 16.45;
left = -57;
right = 53.6;
half_w = 23.3;
wall = 2.4;
bottom = -battery_depth - wall;
top = 14.2;
switches = [0.72, 9.02, 24.65]; // RST, PWR, BOOT
key_h = 2.9;
key_w = 4.6;
key_inner = 16.82 + switch_gap;
key_outer = half_w + 1.1;
key_z = -1.75;
case_blue = "#21384c";
cap_blue = "#42617a";
key_color = "#36c6ae";

assert(battery_depth >= 12 && pilot_d > 0 && pilot_d < 2.8);
assert(side_gap > 0 && side_gap < 1.3 && hold_gap >= 0 && hold_gap < 2);
assert(key_gap > 0 && key_gap < 0.5 && switch_gap > 0 && switch_gap < 0.85);
assert(usb_height > 0 && abs(usb_y) + usb_width/2 < half_w - wall);
assert(antenna_z + antenna_d/2 < top - 1.5);

// Rounded rectangle centred on XY, extending up from Z = 0.
module rounded(w, d, r, h) {
    linear_extrude(h)
        offset(r = r) square([w - 2*r, d - 2*r], center = true);
}

module profile(z, inset, h = eps) {
    translate([(left+right)/2, 0, z])
        rounded(right-left-2*inset, 2*(half_w-inset), 6-inset, h);
}

module screw_positions() {
    for (x = [-40.5, 40.5], side = [-1, 1])
        translate([x, side*19.85, 0]) children();
}

// The two halves meet at the PCB underside. Both end openings cross the
// seam, letting the board and its attached jack drop straight into the tray.
module shell(lid) {
    low = lid ? 0 : bottom;
    high = lid ? top : 0;
    inside = lid ? -eps : bottom + wall;
    bevel_low = lid ? 0.4 : 1.6;
    bevel_high = lid ? 1.0 : 0.4;
    difference() {
        union() {
            hull() {
                profile(low, bevel_low);
                profile(low+bevel_low, 0);
            }
            profile(low+bevel_low, 0, high-low-bevel_low-bevel_high);
            hull() {
                profile(high-bevel_high-eps, 0);
                profile(high-eps, bevel_high);
            }
        }
        translate([(left+right)/2, 0, inside])
            rounded(right-left-2*wall, 2*(half_w-wall), 6-wall, high-low-wall+eps);
    }
    screw_positions() translate([0, 0, lid ? 0 : bottom+2])
        cylinder(r = 2.9, h = high-low-2);
}

module ports() {
    translate([right-wall-1, usb_y, usb_z])
        rotate([90, 0, 90]) rounded(usb_width, usb_height, 2.3, wall+2);
    translate([left-1, antenna_y, antenna_z])
        rotate([0, 90, 0]) cylinder(d = antenna_d, h = wall+2);
}

module ledges() {
    // Short supports under the bare margins, clear of the cell and coax.
    for (side = [-1, 1], x = [-32, -14])
        translate([x, side*17.8, -(battery_depth+eps)/2])
            cube([5, 7.2, battery_depth+eps], center = true);
    // Leave the two coax routes beside BOOT and stop before the underside
    // component at X = 33.62. Route leads outside the key's guide.
    for (side = [-1, 1])
        translate([31.95, side*17.8, -(battery_depth+eps)/2])
            cube([2.6, 7.2, battery_depth+eps], center = true);
    // End stop opposite the USB wall, below the acrylic overhang.
    translate([left+wall-eps, -15, -battery_depth-eps])
        cube([-50.55-(left+wall)+eps, 4, battery_depth+eps]);
}

module keyway() {
    // Open top slots let the lid capture the keys. The wider pocket limits
    // travel in both directions and prevents the key from falling out.
    depth = -key_z + key_h/2 + key_gap;
    translate([-key_w/2-key_gap, -half_w-2, -depth])
        cube([key_w+2*key_gap, 10, depth+eps]);
    translate([-3.5-key_gap, -21.25, -depth])
        cube([7+2*key_gap, 3.25, depth+eps]);
}

module base() {
    difference() {
        union() {
            shell(false);
            ledges();
            for (guide = [[-4, 15], [20.1, 29.2]])
                translate([guide.x, -half_w+1, -battery_depth-eps])
                    cube([guide.y-guide.x, half_w-1-17.35, battery_depth+eps]);
        }
        ports();
        for (x = switches) translate([x, 0, 0]) keyway();
        screw_positions() translate([0, 0, -9]) cylinder(d = pilot_d, h = 9+eps);
    }
}

module retainers() {
    // Locate the assembly by the sides and the two raised acrylic ends.
    for (side = [-1, 1], x = [-32, -14, 33])
        translate([x, side*(pcb_half+side_gap+2.3), (top-wall+eps)/2])
            cube([5, 4.6, top-wall+eps], center = true);
    for (pad = [[-47, -8, 9.5], [-47, 7, 9.5], [46, -8, 7.65], [46, 0, 7.65]]) {
        z = pad.z + hold_gap;
        translate([pad.x-1.8, pad.y-2, z]) cube([3.6, 4, top-wall-z+eps]);
    }
}

module window() {
    translate([screen_x, screen_y, top-wall-eps]) hull() {
        rounded(window_w, window_h, 1.5, 0.6);
        translate([0, 0, wall+eps]) rounded(window_w+3.6, window_h+3.6, 3.3, eps);
    }
}

module marking(label, x, y, size) {
    translate([x, y, top-0.4])
        linear_extrude(0.4+eps)
            text(label, size, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
}

module lid() {
    difference() {
        union() {
            shell(true);
            retainers();
        }
        ports();
        window();
        screw_positions() translate([0, 0, -eps]) cylinder(d = 2.9, h = top+2*eps);
        if (engrave) {
            marking("Clikka", 19, 2, 7);
            for (i = [0:2]) marking(["RST", "PWR", "BOOT"][i], switches[i], -18.2, 2.3);
        }
    }
}

module key() {
    translate([0, -(key_inner+key_outer)/2, key_z-key_h/2])
        rounded(key_w, key_outer-key_inner, 0.6, key_h);
    translate([0, -20.2, key_z-key_h/2]) rounded(7, 1.5, 0.4, key_h);
}

// Simplified hardware for preview only. The second USB sits under the lid.
module hardware() {
    color("#19222a") rounded(100.13, 32.89, 2, 1);
    color("#293444") translate([-2, 0, -20]) rounded(78, 22, 1.5, 20);
    color("#788796") translate([16.5, -2, 6.85]) rounded(46, 21.3, 0.5, 0.8);
    color("#73909e") {
        translate([-47.3, 0, 1]) rounded(5.4, 32.89, 1, 8.5);
        translate([45.75, 0, 1]) rounded(10.1, 32.89, 1, 6.65);
        translate([-27.25, 0, 1]) rounded(34.5, 23, 1, 5.3);
    }
    color("#bbc9d0") {
        translate([43.6, usb_y, usb_z]) rotate([90, 0, 90]) difference() {
            rounded(8.94, 3.2, 1.45, 7.35);
            translate([0, 0, 1]) rounded(8.3, 2.6, 1.2, 7);
        }
        translate([-7.75, -12.25, 7.65]) cube([7.3, 8.94, 3.16]);
    }
    color("#d4a254") translate([-62, antenna_y, antenna_z])
        rotate([0, 90, 0]) cylinder(d = 6.3, h = 13);
    color("#11202b") translate([-27.25, 0, 6.3]) rounded(34.5, 23, 0.5, 1.55);
    color("#81e4e0") translate([-27.25, -2, 7.86])
        linear_extrude(0.01) text("Clikka RX", 3.3, halign = "center", valign = "center");
}

module print_lid() {
    translate([0, 0, top]) rotate([180, 0, 0]) lid();
}

module print_key() {
    translate([0, (key_inner+key_outer)/2, key_h/2-key_z]) key();
}

if (part == "assembly" || part == "exploded") {
    lift = part == "exploded" ? 32 : 0;
    color(case_blue) base();
    color(cap_blue) translate([0, 0, lift]) lid();
    for (x = switches) color(key_color) translate([x, -lift/3, 0]) key();
    if (show_hardware) translate([0, 0, lift/2]) hardware();
} else if (part == "base") translate([0, 0, -bottom]) base();
else if (part == "lid") print_lid();
else if (part == "key") print_key();
else if (part == "plate") {
    translate([0, 0, -bottom]) base();
    translate([0, 53, 0]) print_lid();
    for (i = [-1:1]) translate([65, 15*i, 0]) print_key();
} else assert(false, "Select assembly, exploded, base, lid, key or plate.");
