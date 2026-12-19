// Included by ../charging-dock.scad. Change dimensions there.
$fn = 48;
eps = 0.02;
port_y = device_d/2 - port_from_back;
pocket_w = device_w + 2*clearance;
pocket_d = device_d + 2*clearance;
pitch = pocket_w + wall;
block_w = bays*pocket_w + (bays+1)*wall;
block_d = pocket_d + 2*wall;
block_h = floor_z + pocket_depth;
base_w = block_w*base_scale;
base_d = block_d*base_scale;
shoulder_z = floor_z + plug_protrusion - metal_h;
exit_z = shoulder_z - plug_body_h;
well_w = socket_w + 2*plug_clearance;
well_d = socket_d + 2*plug_clearance;
stack_h = socket_h - plug_body_h;
spacer_slot = boot_max + 0.6;
kit_sizes = [0.5,1,2,4,8];
cable_z = tab_t + tab_clearance + cable_d/2;
tab_y1 = well_d/2 + tab_w/2 + 0.5;
tab_y2 = base_d/2 - port_y - tab_w/2 - 0.5;

// The key rests on the track floor. Its two tips extend past the well into
// solid plastic. Both outer edges are supported for the entire plug length.
key_z = shoulder_z - socket_h - key_clearance - key_t;
key_half = well_w/2 + 2.6;
track_half = key_half + key_clearance;
track_top = key_z + key_t + 2*key_clearance;
fork_half = boot_max/2 + detent + key_clearance + 0.25;
bump_y = -well_d/2 - 2;
tip_y = bump_y - 2;
rear_y = base_d/2 - port_y;
grip_y = rear_y - (base_d-block_d)/2 * key_z/block_h + 0.6;

assert(part == "assembly" || part == "dock" || part == "coupon" || part == "usb-test" ||
       part == "key" || part == "kit" || part == "spacer" || part == "section" || part == "cable-clearance" ||
       part == "key-clearance" || part == "body-clearance", "Unknown part");
assert(bays == 1 || bays == 2, "Choose one or two bays");
assert(0 < bottom_d && bottom_d <= middle_d && middle_d <= device_d);
assert(0 < middle_h && middle_h < full_h && full_h <= pocket_depth-lead_in);
assert(rear_inset >= 0 && rear_inset <= device_d-bottom_d);
assert(corner_r > 0 && corner_r < min(device_w,bottom_d)/2);
assert(clearance >= 0 && lead_in >= 0 && wall-2*lead_in >= 2);
assert(pocket_depth <= lower_body_h && lower_body_h < device_h, "Keep the rim below the screen");
assert(base_scale >= 1 && outer_r > 0 && outer_r <= wall);
assert(plug_clearance > 0 && plug_body_h > 0 && min(metal_d,metal_w) > 0.8 && metal_d <= metal_w);
assert(plug_protrusion > 0 && plug_protrusion < pocket_depth && metal_h-plug_protrusion >= 1.2,
       "Leave a printable ledge above the overmould");
assert(abs(port_x)+track_half+detent+2 < device_w/2);
assert(abs(port_y-section_y(bottom_d))+metal_d/2+plug_clearance < bottom_d/2);
assert(metal_w+2*plug_clearance < plug_w && metal_d+2*plug_clearance < plug_d);
assert(plug_w <= socket_w && plug_d <= socket_d && stack_h >= 2, "Plug exceeds well capacity");
assert(spacer_h >= 0.4 && socket_d-spacer_slot >= 2.4, "Leave a connected U around the boot");
assert(key_t >= 2 && key_clearance > 0 && key_clearance <= 0.5 && detent > 0 && detent <= 0.8);
assert(boot_d >= cable_d && boot_h >= 0 && boot_d <= min(plug_d,boot_max));
assert(plug_w-spacer_slot >= 2.4, "Need flat shoulders either side of the boot");
assert(socket_w/2-fork_half >= 2, "Key needs to support both sides of the stack");
assert(port_y+tip_y-key_clearance > -block_d/2+2 && grip_y > well_d/2+4);
assert(key_z >= cable_slot_h+2, "Raise floor_z for solid rails above the cable arch");
assert(shoulder_z-track_top > track_half-well_w/2+3, "Leave enough straight well to locate plug");
assert(cable_slot_w > 0 && cable_slot_w < well_w);
assert(cable_roof_r > 0 && cable_roof_r < cable_slot_w/4);
assert(cable_slot_h > cable_slot_w/2+cable_roof_r);
assert(cable_d > 0 && cable_bend_r >= cable_d && tab_t >= 1.5 && tab_w >= 2);
assert(tab_root_flare >= 0);
assert(tab_overlap > 0 && tab_clearance >= 0.2);
assert(cable_slot_w/2-tab_overlap >= cable_d+tab_clearance,
       "Widen the channel for sideways cable insertion beside the tabs");
assert(cable_z+cable_d/2+tab_clearance < cable_slot_h);
assert(cable_slot_h >= cable_z+(cable_slot_w/2+tab_overlap)/2+cable_d/sqrt(2)+tab_clearance,
       "Raise the arch to leave room for sideways cable loading");
assert(min(exit_z-boot_h,key_z+key_t)-key_clearance >= cable_z+cable_bend_r,
       "Raise floor_z to accommodate this boot and bend radius");
assert(tab_y2-tab_y1 >= tab_w+2*tab_root_flare+1,
       "Not enough channel between the reinforced tab roots");

function bay_x(i) = (i-(bays-1)/2)*pitch;
// Share the loss of depth between front and rear in the measured ratio.
function section_y(d) = device_d == bottom_d ? 0 :
    (device_d-d)*(0.5-rear_inset/(device_d-bottom_d));

module base_hull(w,d,r,h) {
    hull() for(x=[-w/2+r,w/2-r],y=[-d/2+r,d/2-r])
        translate([x,y,0]) cylinder(r=r,h=h);
}

// Hull adjacent pairs only. A single convex hull would skip the middle
// measurement. Positive offsets expand all four sides including the radii.
module profile(gap, height, flare=0, w=device_w) {
    stations = [[0,bottom_d,0], [middle_h,middle_d,0], [full_h,device_d,0],
                [height-flare,device_d,0], [height,device_d,flare]];
    for(i=[0:len(stations)-2]) if(stations[i+1][0] > stations[i][0])
        hull() for(j=[i,i+1]) {
            s = stations[j];
            pad = gap+s[2];
            translate([0,section_y(s[1]),s[0]])
                base_hull(w+2*pad,s[1]+2*pad,corner_r+pad,eps);
        }
}

module tip_cut() {
    translate([0,0,-eps])
        base_hull(metal_w+2*plug_clearance,metal_d+2*plug_clearance,
                  metal_d/2+plug_clearance-eps,metal_h+2*eps);
}

// In port coordinates. Both the desktop dock and the horizontal rack insert
// use this shoulder, fork track and plug well.
module plug_mount_cut() {
    translate([-well_w/2,-well_d/2,-eps]) cube([well_w,well_d,shoulder_z+eps]);
    translate([0,0,shoulder_z]) tip_cut();
    key_track();
}

module dock_body() {
    difference() {
        hull() {
            base_hull(base_w,base_d,outer_r*base_scale,eps);
            translate([0,0,block_h-eps]) base_hull(block_w,block_d,outer_r,eps);
        }
        for(i=[0:bays-1]) translate([bay_x(i),0,0]) {
            translate([0,0,floor_z]) profile(clearance,pocket_depth,lead_in);
            translate([port_x,port_y,0]) {
                plug_mount_cut();
                cable_channel_cut();
            }
        }
    }
}

// Plan view, +Y towards the user inserting the fork from the rear.
// The pockets let the arms spring out only once the key is fully home.
module key_track() {
    translate([0,0,key_z]) linear_extrude(track_top-key_z) {
        translate([-track_half,tip_y-key_clearance])
            square([2*track_half,rear_y-tip_y+key_clearance+eps]);
        for(side=[-1,1]) scale([side,1]) translate([track_half-eps,tip_y-key_clearance])
            square([detent+key_clearance+eps,bump_y+1.4-tip_y+2*key_clearance]);
    }
    // At the crossing a bridge would end in mid-air against the well.
    // Taper back to the plug width at 45 degrees on these two sides.
    hull() for(half=[track_half-eps,well_w/2-eps])
        translate([-half,-well_d/2,track_top+track_half-half-3*eps])
            cube([2*half,well_d,eps]);
}

module key() {
    linear_extrude(key_t) {
        for(side=[-1,1]) scale([side,1]) polygon([
            [fork_half,tip_y+1], [fork_half+1,tip_y],
            [key_half-0.7,tip_y], [key_half+key_clearance+detent,bump_y],
            [key_half,bump_y+1.4], [key_half,grip_y+1], [fork_half,grip_y+1]
        ]);
        // The wider lip stays outside the rear face for finger removal.
        hull() for(x=[-key_half,key_half])
            translate([x,grip_y+2]) circle(r=2);
        translate([-key_half,grip_y-3]) square([2*key_half,5]);
    }
}

// Slide around the cable from the side before feeding the stack up the well.
// The rounded closed end also locates the boot. No connector threading.
module spacer(h) {
    difference() {
        base_hull(socket_w,socket_d,1,h);
        translate([0,0,-eps]) linear_extrude(h+2*eps) {
            circle(d=spacer_slot);
            translate([-spacer_slot/2,0]) square([spacer_slot,socket_d]);
        }
    }
}

module kit() {
    key();
    for(i=[0:len(kit_sizes)-1])
        translate([key_half+socket_w/2+5,tip_y+socket_d/2+i*(socket_d+3),0])
            spacer(kit_sizes[i]);
}

module cable_channel_cut() {
    // 45-degree shoulders meet a small rounded crown, instead of a broad flat bridge.
    translate([0,rear_y+eps,0]) rotate([90,0,0])
        linear_extrude(base_d/2-port_y+eps) hull() {
            translate([-cable_slot_w/2,-eps])
                square([cable_slot_w,cable_slot_h-cable_slot_w/2+eps]);
            translate([0,cable_slot_h-cable_roof_r*sqrt(2)]) circle(r=cable_roof_r);
        }
}

module cable_tabs() {
    // Opposite-side ledges: one near the bend, the other near the cable exit.
    for(i=[0:1]) translate([0,i == 0 ? tab_y1 : tab_y2,0])
        scale([i == 0 ? 1 : -1,i == 0 ? 1 : -1,1])
            linear_extrude(tab_t) polygon([
                [-cable_slot_w/2-1,-tab_w/2],
                [tab_overlap,-tab_w/2],
                [tab_overlap,tab_w/2],
                [-cable_slot_w/2+1,tab_w/2+tab_root_flare],
                [-cable_slot_w/2-1,tab_w/2+tab_root_flare]
            ]);
}

module dock() {
    union() {
        dock_body();
        for(i=[0:bays-1]) translate([bay_x(i)+port_x,port_y,0]) cable_tabs();
    }
}

module cable_reference() {
    if(boot_h > 0) translate([0,0,exit_z-boot_h]) cylinder(d=boot_d,h=boot_h);
    translate([0,0,cable_z+cable_bend_r])
        cylinder(d=cable_d,h=exit_z-cable_z-cable_bend_r+eps);
    for(angle=[0:10:80]) hull() for(a=[angle,angle+10])
        translate([0,cable_bend_r*(1-cos(a)),cable_z+cable_bend_r*(1-sin(a))])
            sphere(d=cable_d);
    translate([0,cable_bend_r,cable_z]) rotate([-90,0,0])
        cylinder(d=cable_d,h=base_d/2-port_y-cable_bend_r+8);
}

module usb_reference(contact_gap=0) {
    color([0.12,0.13,0.14])
        translate([-plug_w/2,-plug_d/2,exit_z]) cube([plug_w,plug_d,plug_body_h-contact_gap]);
    color("silver") translate([0,0,shoulder_z]) difference() {
        base_hull(metal_w,metal_d,metal_d/2-eps,metal_h);
        translate([0,0,0.5]) base_hull(metal_w-0.8,metal_d-0.8,(metal_d-0.8)/2-eps,metal_h);
    }
    color([0.12,0.13,0.14]) translate([-3,-0.3,shoulder_z+1]) cube([6,0.6,metal_h-1.5]);
}

// A shallow floor keeps the same stop and metal opening as the full dock.
module coupon() {
    t = floor_z-shoulder_z;
    difference() {
        base_hull(pocket_w+2*(lead_in+2),pocket_d+2*(lead_in+2),outer_r,t+pocket_depth);
        translate([0,0,t]) profile(clearance,pocket_depth,lead_in);
        translate([port_x,port_y,0]) tip_cut();
    }
}

// Crop a working bay around the connector, retaining both ends of its track.
module usb_test() {
    half = track_half+detent+3;
    intersection() {
        dock();
        translate([bay_x(0)+port_x-half,port_y+tip_y-3,0])
            cube([2*half,rear_y-tip_y+4,floor_z]);
    }
}

module at_ports() {
    for(i=[0:bays-1]) translate([bay_x(i)+port_x,port_y,0]) children();
}

module assembly(cut=false) {
    color([0.25,0.31,0.37]) difference() {
        dock();
        if(cut) translate([bay_x(0)+port_x,-base_d,-eps])
            cube([base_w,2*base_d,block_h+2*eps]);
    }
    for(i=[0:(cut ? 0 : bays-1)]) {
        translate([bay_x(i)+port_x,port_y,0]) {
            color([0.05,0.68,0.63]) translate([0,0,key_z]) key();
            color([0.45,0.80,0.77]) translate([0,0,key_z+key_t]) spacer(stack_h);
            usb_reference();
            color([0.94,0.47,0.12]) cable_reference();
        }
        if(show_device) %translate([bay_x(i),0,floor_z]) profile(0,device_h);
    }
}

if(part == "dock") dock();
if(part == "key") key();
if(part == "spacer") spacer(spacer_h);
if(part == "kit") kit();
if(part == "coupon") coupon();
if(part == "usb-test") usb_test();
if(part == "assembly" || part == "section") assembly(part == "section");

// Exclude the intended contact planes by eps for solid intersection tests.
if(part == "body-clearance") intersection() {
    dock();
    union() for(i=[0:bays-1]) translate([bay_x(i),0,floor_z+eps]) profile(0,device_h);
}
if(part == "key-clearance") intersection() {
    dock();
    at_ports() translate([0,0,key_z+eps]) {
        key();
        translate([0,0,key_t]) spacer(stack_h);
    }
}
if(part == "cable-clearance") intersection() {
    union() {
        dock();
        at_ports() translate([0,0,key_z]) {
            key();
            translate([0,0,key_t]) spacer(stack_h);
        }
    }
    at_ports() {
        usb_reference(eps);
        cable_reference();
    }
}
