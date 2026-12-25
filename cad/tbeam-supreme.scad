// Clikka receiver | LILYGO T-Beam S3 Supreme V3.0 | millimetres
// https://github.com/Xinyuan-LilyGO/LilyGo-LoRa-Series/tree/master/dimensions
// T-BEAM-SUPREME-V3.0.DXF and T-Beam-Supreme.zip (3d_file-1105.stp).
// Z = 0 at the case seam. OLED left, USB right, switches towards you.
//
// Seat the stock assembly with its clear carrier and antenna jack in place.
// Drop the three keys into the guides, longer ends out. Align both ports
// and press above the four catches. Lift at the seam grips to reopen.
// Print lid and lettering face down together, preserving their shared origin.

/* [Display] */
part = "assembly"; // [assembly,exploded,base,lid,lettering,key,plate]
show_hardware = true;
engrave = true;

/* [Fit] */
// From the PCB underside to the inside floor. Allow for holder and cell.
battery_clearance = 20.5;
// Width of the centred battery holder and fitting allowance on each side.
battery_width = 21;
battery_side_gap = 0.25;
// PCB underside below the seam, adjusted for the button inserts.
pcb_recess = 3.5; // [0:0.1:4]
// Measured board width and insertion clearance per side at the base steps.
pcb_width = 33;
pcb_side_gap = 0.2;
// Clearance on each side of the carrier at the lid's locating ribs.
side_gap = 0.45;
// Clearance between the four lid pads and the two acrylic end blocks.
hold_gap = 0.85;
// Inward projection from the inside of the antenna wall.
antenna_rib = 3.05;
// Sliding allowance on each side of a printed button.
key_gap = 0.25;
// Distance from the inner end of a key to the unpressed switch.
switch_gap = 0.45;

/* [Openings] */
// Connector heights relative to the PCB underside.
usb_y = 7.48;
// Equal side gaps. Raise the old axis by (4.1 - 2.8)/2 = 0.65 mm.
usb_z = 3.6;
// Visible port in the original 15 x 9 opening measured 8.2 x 2.1.
usb_gap = 0.5;
// Clearance for the 12 x 7 mm moulded plug shoulder.
plug_gap = 0.45;
usb_recess = 2.15;
// For a moulding that seats against the socket, omit the thin inner lip.
full_depth_usb = false;
antenna_y = 9.75;
antenna_z = 3.5;
antenna_d = 15.8;
screen_x = -27.25;
screen_y = -2.2; // Positive Y is up with "CLIKKA RX" upright.
window_w = 33;
window_h = 19;
// From the outside of the lid to the display glass, including the roof.
screen_depth = 7.3;
screen_gap = 0.2;
screen_wall = 1.2;

/* [Hidden] */
$fn = 64;
eps = 0.02;
carrier_half = 16.45;
rib_inner = battery_width/2 + battery_side_gap;
left = -57;
right = 53.6;
half_w = 23.3;
wall = 2.4;
battery_depth = battery_clearance + pcb_recess;
bottom = -battery_depth - wall;
pcb_z = -pcb_recess;
// Preserve the original PCB-to-lid gap and rack height as the seam moves.
top = 15.2 + pcb_z;
inlay_depth = 0.8; // Four white layers at 0.20 mm, flush with the black face.
marking_x = 22; // Leave 4 mm between the C and the screen bevel.
snap_width = 8;
inner_wall = half_w-wall;
usb_width = 8.2 + 2*usb_gap;
usb_height = 2.1 + 2*usb_gap;
usb_lip = 0.45;
screen_tip = top-screen_depth+screen_gap;
carrier_right = -44.6; // Inside edge of the acrylic block at the antenna end.
step_inner = pcb_width/2 + pcb_side_gap;
switches = [0.72, 9.02, 24.65]; // RST, PWR, BOOT
key_h = 2.9;
key_w = 4.6;
key_inner = 16.82 + switch_gap;
key_outer = half_w + 1.1;
key_z = -1.75;
case_color = "#242527";

assert(battery_clearance >= 12 && antenna_rib > 0);
assert(battery_width > 0 && battery_side_gap >= 0 && rib_inner < pcb_width/2);
assert(pcb_recess >= 0 && pcb_recess <= 4);
assert(pcb_side_gap >= 0 && step_inner < inner_wall);
assert(side_gap > 0 && side_gap < 1.3 && hold_gap >= 0 && hold_gap < 2);
assert(key_gap > 0 && key_gap < 0.5 && switch_gap > 0 && switch_gap < 0.85);
assert(usb_gap > 0 && usb_gap <= 0.5 && plug_gap > 0);
assert(abs(usb_y) + 6 + plug_gap < inner_wall);
assert(usb_recess > 0 && usb_recess+usb_lip < 2.65);
assert(pcb_z + antenna_z + antenna_d/2 < top - 1.5);
assert(screen_wall > 0 && screen_wall <= 1.5);
assert(screen_gap >= 0 && screen_tip > 0 && screen_tip < top-wall);
assert(screen_x-window_w/2 >= carrier_right+0.2+0.4);

// Rounded rectangle centred on XY, extending up from Z = 0.
module rounded(w, d, r, h) {
    linear_extrude(h)
        offset(r = r) square([w - 2*r, d - 2*r], center = true);
}

module profile(z, inset, h = eps) {
    translate([(left+right)/2, 0, z])
        rounded(right-left-2*inset, 2*(half_w-inset), 6-inset, h);
}

// Local Y points out from the inside of each long wall. Both halves print
// from their outside faces, with the catches growing towards the open seam.
module snap_positions() {
    for (x = [-41, 41], side = [-1, 1])
        translate([x, side*inner_wall, 0]) scale([1, side, 1]) children();
}

module snap_profile(width, points) {
    rotate([90, 0, 90]) linear_extrude(width, center = true) polygon(points);
}

module snap() {
    // 1.65 mm spring with a flared root, 0.55 mm wall gap and 0.75 mm
    // engagement. The longer lower ramp cams the spring in on assembly.
    root = top-wall+eps;
    snap_profile(snap_width, [
        [-3.2,root], [-2.2,root-1.2], [-2.2,-6.5], [-0.55,-6.5],
        [0.75,-4.6], [0.75,-4.2], [-0.55,-2.9], [-0.55,root]
    ]);
}

module socket() {
    // Blind recess with 0.3 mm shoulder clearance and a self-supporting roof.
    snap_profile(snap_width+0.8, [
        [-eps,-6.7], [1.1,-6.7], [1.1,-4.25], [-eps,-3.15+eps]
    ]);
}

module seam_grips() {
    for (side = [-1, 1])
        translate([-27, side*(half_w+0.9), 0])
            rotate([0,90,0]) cylinder(r=2.2, h=15, center=true);
}

// Height from the case bottom for the rack's USB lead.
function tbeam_usb_height() = pcb_z + usb_z - bottom;
function tbeam_base_height() = -bottom;

// Both end openings cross the seam so the attached jacks can drop into the tray.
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
}

// The socket ends 2.65 mm inside the face. Thicken the inner wall locally
// so a full extrusion remains between the two openings at the recess floor.
module usb_surround(lid) {
    depth = usb_recess+usb_lip;
    h = 3.5+plug_gap+1+abs(pcb_z+usb_z);
    if (depth > wall)
        translate([right-depth, usb_y-7-plug_gap, lid ? 0 : -h])
            cube([depth-wall+eps, 14+2*plug_gap, h]);
}

module ports(through) {
    translate([right-wall-1, usb_y, pcb_z+usb_z])
        rotate([90, 0, 90]) rounded(usb_width, usb_height, 0.85+usb_gap, wall+2);
    depth = through ? wall+eps : usb_recess;
    translate([right-depth, usb_y, pcb_z+usb_z])
        rotate([90, 0, 90]) rounded(12+2*plug_gap, 7+2*plug_gap, 1.2, depth+eps);
    translate([left-1, antenna_y, pcb_z+antenna_z])
        rotate([0, 90, 0]) cylinder(d = antenna_d, h = wall+2);
}

module ledges() {
    // Extend each support to the battery channel. Keep the last pair
    // short along X for the coax routes and underside component at X = 33.62.
    for (side = [-1, 1], rib = [[-32, 5], [-14, 5], [31.95, 2.6]])
        translate([rib.x-rib.y/2, 0, 0]) scale([1, side, 1]) {
            translate([0, rib_inner, -battery_depth-eps])
                cube([rib.y, inner_wall-rib_inner+eps, battery_depth+pcb_z+eps]);
            // The outer strip continues up to the seam to locate the PCB.
            translate([0, step_inner, pcb_z-eps])
                cube([rib.y, inner_wall-step_inner+eps, pcb_recess+eps]);
        }
    // Stop the antenna-wall rib 0.9 mm below the seam.
    translate([left+wall-eps, -15, -battery_depth-eps])
        cube([antenna_rib+eps, 4, battery_depth-0.9+eps]);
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

module base(through = full_depth_usb) {
    difference() {
        union() {
            shell(false);
            if (!through) usb_surround(false);
            ledges();
            for (guide = [[-4, 15], [20.1, 29.2]])
                translate([guide.x, -half_w+1, -battery_depth-eps])
                    cube([guide.y-guide.x, half_w-1-17.35, battery_depth+eps]);
        }
        ports(through);
        for (x = switches) translate([x, 0, 0]) keyway();
        snap_positions() socket();
        seam_grips();
    }
}

module retainers() {
    // Locate the assembly by the sides and the two raised acrylic ends.
    for (side = [-1, 1], x = [-32, -14, 33])
        translate([x, side*(carrier_half+side_gap+2.3), (top-wall+eps)/2])
            cube([5, 4.6, top-wall+eps], center = true);
    for (pad = [[-47, -8, 9.5], [-47, 7, 9.5], [46, -8, 7.65], [46, 0, 7.65]]) {
        z = pcb_z + pad.z + hold_gap;
        translate([pad.x-1.8, pad.y-2, z]) cube([3.6, 4, top-wall-z+eps]);
    }
}

// Continue the straight part of the opening down to just above the glass.
// Relieve the outside of the left skirt where it passes the acrylic support.
module screen_skirt() {
    difference() {
        translate([screen_x, screen_y, screen_tip])
            rounded(window_w+2*screen_wall, window_h+2*screen_wall,
                    1.5+screen_wall, top-wall-screen_tip+eps);
        translate([left, -half_w, screen_tip-eps])
            cube([carrier_right+0.2-left, 2*half_w, pcb_z+9.5+0.25-screen_tip+eps]);
    }
}

module window() {
    translate([screen_x, screen_y, screen_tip-eps])
        rounded(window_w, window_h, 1.5, top-wall-screen_tip+2*eps);
    translate([screen_x, screen_y, top-wall-eps]) hull() {
        rounded(window_w, window_h, 1.5, 0.6);
        translate([0, 0, wall+eps]) rounded(window_w+3.6, window_h+3.6, 3.3, eps);
    }
}

module marking(extra = 0) {
    for (line = [["CLIKKA", 7.6], ["RX", -7.6]])
        translate([marking_x, line[1], top-inlay_depth])
            linear_extrude(inlay_depth+extra)
                text(line[0], 10.5, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
}

module lid(through = full_depth_usb) {
    difference() {
        union() {
            shell(true);
            if (!through) usb_surround(true);
            retainers();
            screen_skirt();
            snap_positions() snap();
        }
        ports(through);
        window();
        seam_grips();
        if (engrave) marking(eps);
    }
}

module key() {
    translate([0, -(key_inner+key_outer)/2, key_z-key_h/2])
        rounded(key_w, key_outer-key_inner, 0.6, key_h);
    translate([0, -20.2, key_z-key_h/2]) rounded(7, 1.5, 0.4, key_h);
}

// Simplified hardware for preview only. The second USB sits under the lid.
module hardware() translate([0, 0, pcb_z]) {
    color("#19222a") rounded(100.13, pcb_width, 2, 1);
    color("#293444") translate([-2, 0, -20]) rounded(78, battery_width, 1.5, 20);
    color("#788796") translate([16.5, -2, 6.85]) rounded(46, 21.3, 0.5, 0.8);
    color("#73909e") {
        translate([-47.3, 0, 1]) rounded(5.4, 32.89, 1, 8.5);
        difference() {
            translate([45.75, 0, 1]) rounded(10.1, 32.89, 1, 6.65);
            // Clearance for the USB shell in the simplified acrylic end block.
            translate([43.5, usb_y, usb_z]) rotate([90, 0, 90]) rounded(9.14, 3.4, 1.55, 7.55);
        }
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
        translate([x, -14.8, 1.75]) cube([4.6, 2.3, 3.5], center = true);
        translate([x, -16.385, 1.75]) cube([1.8, 0.87, 1.5], center = true);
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
    color(case_color) base();
    translate([0, 0, lift]) {
        color(case_color) lid();
        if (engrave) color("white") marking();
    }
    for (x = switches) color(case_color) translate([x, -lift/3, 0]) key();
    if (show_hardware) translate([0, 0, lift/2]) hardware();
} else if (part == "base") translate([0, 0, -bottom]) base();
else if (part == "lid") print_lid();
else if (part == "lettering") translate([0, 0, top]) rotate([180, 0, 0]) marking();
else if (part == "key") print_key();
else if (part == "plate") {
    translate([0, 0, -bottom]) base();
    translate([0, 53, 0]) print_lid();
    for (i = [-1:1]) translate([65, 15*i, 0]) print_key();
} else assert(false, "Select assembly, exploded, base, lid, key or plate.");
