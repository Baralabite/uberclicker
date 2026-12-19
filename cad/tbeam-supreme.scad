// Clikka receiver | LILYGO T-Beam S3 Supreme V3.0 | millimetres
// https://github.com/Xinyuan-LilyGO/LilyGo-LoRa-Series/tree/master/dimensions
// T-BEAM-SUPREME-V3.0.DXF and T-Beam-Supreme.zip (3d_file-1105.stp).
// Z = 0 at the case seam. OLED left, USB right, switches towards you.
//
// Print base, lid and three copies of key as exported. Heat-set four M2 x 3 mm
// brass inserts (3.6 mm OD) flush in the base before fitting the electronics.
// Seat the stock assembly with its clear carrier and antenna jack in place.
// Drop keys into the guides, longer ends out. Close with four M2 x 8 mm
// socket-head screws using a straight hex driver.

/* [Display] */
part = "assembly"; // [assembly,exploded,base,lid,key,plate]
show_hardware = true;
engrave = true;

/* [Fit] */
// From the seam to the inside floor. Allow for holder and cell.
battery_depth = 21.5;
// Lower the supports by one PCB thickness so the board top meets the rim.
pcb_recess = 1.0; // [0:0.1:1]
// Clearance on each side of the carrier at the locating ribs.
side_gap = 0.45;
// Air above the two acrylic end blocks.
hold_gap = 0.45;
// Match the bore to your M2 heat-set insert manufacturer's recommendation.
insert_bore = 3.2;
// Sliding allowance on each side of a printed button.
key_gap = 0.25;
// Distance from the inner end of a key to the unpressed switch.
switch_gap = 0.45;

/* [Openings] */
// Connector heights relative to the PCB underside.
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
pcb_z = -pcb_recess;
screw_seat = 4.5; // 3.5 mm of the 8 mm screw enters the base.
switches = [0.72, 9.02, 24.65]; // RST, PWR, BOOT
key_h = 2.9;
key_w = 4.6;
key_inner = 16.82 + switch_gap;
key_outer = half_w + 1.1;
key_z = -1.75;
case_blue = "#21384c";
cap_blue = "#42617a";
key_color = "#36c6ae";

assert(battery_depth >= 12 && insert_bore > 2 && insert_bore < 3.8);
assert(pcb_recess >= 0 && pcb_recess <= 1);
assert(side_gap > 0 && side_gap < 1.3 && hold_gap >= 0 && hold_gap < 2);
assert(key_gap > 0 && key_gap < 0.5 && switch_gap > 0 && switch_gap < 0.85);
assert(usb_height > 0 && abs(usb_y) + usb_width/2 < half_w - wall);
assert(pcb_z + antenna_z + antenna_d/2 < top - 1.5);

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

// Height from the case bottom for the rack's USB lead.
function tbeam_usb_height() = pcb_z + usb_z - bottom;

// Both end openings cross the seam so the attached jack can drop into the tray.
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
    translate([right-wall-1, usb_y, pcb_z+usb_z])
        rotate([90, 0, 90]) rounded(usb_width, usb_height, 2.3, wall+2);
    translate([left-1, antenna_y, pcb_z+antenna_z])
        rotate([0, 90, 0]) cylinder(d = antenna_d, h = wall+2);
}

module ledges() {
    // Support only the outer 1.2 mm of the board. Keep the last pair
    // clear of the coax routes and the underside component at X = 33.62.
    inner = pcb_half - 1.2;
    for (side = [-1, 1], rib = [[-32, 5], [-14, 5], [31.95, 2.6]])
        scale([1, side, 1])
            translate([rib.x-rib.y/2, inner, -battery_depth-eps])
                cube([rib.y, half_w-wall-inner+eps, battery_depth+pcb_z+eps]);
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
        screw_positions() translate([0, 0, -5]) cylinder(d = insert_bore, h = 5+eps);
    }
}

module retainers() {
    // Locate the assembly by the sides and the two raised acrylic ends.
    for (side = [-1, 1], x = [-32, -14, 33])
        translate([x, side*(pcb_half+side_gap+2.3), (top-wall+eps)/2])
            cube([5, 4.6, top-wall+eps], center = true);
    for (pad = [[-47, -8, 9.5], [-47, 7, 9.5], [46, -8, 7.65], [46, 0, 7.65]]) {
        z = pcb_z + pad.z + hold_gap;
        translate([pad.x-1.8, pad.y-2, z]) cube([3.6, 4, top-wall-z+eps]);
    }
}

module window() {
    translate([screen_x, screen_y, top-wall-eps]) hull() {
        rounded(window_w, window_h, 1.5, 0.6);
        translate([0, 0, wall+eps]) rounded(window_w+3.6, window_h+3.6, 3.3, eps);
    }
}

module marking() {
    translate([21, 0, top-0.6])
        linear_extrude(0.6+eps)
            text("Clikka RX", 8.6, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
}

module lid() {
    difference() {
        union() {
            shell(true);
            retainers();
        }
        ports();
        window();
        screw_positions() {
            translate([0, 0, -eps]) cylinder(d = 2.4, h = screw_seat+2*eps);
            translate([0, 0, screw_seat]) cylinder(d = 4.4, h = top-screw_seat+eps);
        }
        if (engrave) marking();
    }
}

module key() {
    translate([0, -(key_inner+key_outer)/2, key_z-key_h/2])
        rounded(key_w, key_outer-key_inner, 0.6, key_h);
    translate([0, -20.2, key_z-key_h/2]) rounded(7, 1.5, 0.4, key_h);
}

// Simplified hardware for preview only. The second USB sits under the lid.
module hardware() translate([0, 0, pcb_z]) {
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
    for (x = switches) color("#bbc9d0") {
        translate([x, -14.8, -1.75]) cube([4.6, 2.3, 3.5], center = true);
        translate([x, -16.385, -1.75]) cube([1.8, 0.87, 1.5], center = true);
    }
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
