// Imported with 'use' so the rack and desktop share one M5 fit definition.
include <../charging-dock.scad>

// Leave clearance above the grip at the new 14.3 mm connector height.
rack_grip = 13;
function m5_width_mm() = device_w;
function m5_length_mm() = device_h;
function m5_port_height() = port_from_back;
function m5_dock_height() = max(device_d+3,port_from_back+rack_grip+4);

module m5_key() {
    key(rack_grip);
}

// Origin at the end stop, with the full-depth back on Z=0 and screen up.
module m5_outline(h=device_h, gap=0, flare=0, trim=0) {
    translate([0,0,device_d/2]) mirror([0,0,1]) rotate([90,0,0])
        profile(gap,h,flare,depth_trim=trim);
}

// Stand the same cantilevers upright so they print from the tray, with no
// horizontal unsupported arms. Bevel the contact on both sides along the
// insertion path so the radio cams the springs open in either direction.
module rack_fingers(flexed) {
    point = device_w/2-preload+(flexed ? spring_travel : 0);
    translate([0,-spring_contact,-5-spring_root]) difference() {
        spring_fingers(flexed);
        for(x=[-1,1],y=[-1,1]) scale([x,y,1])
            translate([0,0,spring_contact-spring_ramp-eps])
                linear_extrude(2*spring_ramp+2*eps) polygon([
                    [0,0], [point,0], [point+spring_arrow,spring_ramp],
                    [point+spring_arrow,spring_width], [0,spring_width]
                ]);
    }
}

module m5_receiver(stop,base_h,flexed=false) {
    half = 29.3;
    crown = device_d+3;
    boss_crown = min(crown,port_from_back+rack_grip-0.6);
    slot = spring_width/2+spring_slot;
    assert(pocket_w/2+lead_in+1 <= half && base_h >= 7);
    assert(port_from_back+tip_y-key_clearance+base_h > 2, "Key cuts the tray floor");
    assert(port_from_back+rack_grip > boss_crown, "Key grip must clear the top");
    assert(spring_entry+spring_thickness+spring_travel < 30, "Finger hits rack side");
    difference() {
        union() {
            // One level support from the mouth through the receiver.
            translate([-half,-stop,-base_h]) cube([2*half,stop,base_h+5]);
            translate([-half,-pocket_depth,-base_h])
                cube([2*half,pocket_depth+4,crown+base_h]);
            translate([-15,3,-base_h]) cube([30,30,boss_crown+base_h]);
        }
        // The lead-in flares in width only. Never ramp the back off the bed.
        hull() for(y=[-stop-eps,-stop+6,-pocket_depth])
            let(x=pocket_w/2+(y < -stop ? lead_in : 0))
                translate([-x,y,0]) cube([2*x,eps,6]);
        intersection() {
            m5_outline(pocket_depth,clearance,lead_in,depth_trim);
            translate([-half,-stop,0]) cube([2*half,stop+eps,crown]);
        }
        // Continue the flat datum under the inset foot, leaving the side
        // radii and tapered screen-side guides to locate the M5.
        translate([-device_w/2+corner_r,-stop,0])
            cube([device_w-2*corner_r,stop,device_d/2]);
        translate([-device_w/2+corner_r,-pocket_depth-eps,device_d/2])
            cube([device_w-2*corner_r,pocket_depth+eps,device_d]);
        translate([-device_w/2+0.6,-pocket_depth-eps,device_d/2])
            cube([device_w-1.2,pocket_depth-17+eps,device_d]);
        for(s=[-1,1]) scale([s,1,1]) {
            // Rise inward of the tray release slots, then flare out at 45°.
            translate([0,eps,0]) rotate([90,0,0]) linear_extrude(stop+2*eps)
                polygon([[27,-base_h-eps],[half+1,-base_h-eps],[half+1,4-base_h],
                         [27,0.5-base_h]]);
            if(spring_active) translate([device_w/2-2,-spring_contact-slot,-5])
                cube([8,2*slot,crown+6]);
        }
        translate([port_x,floor_z,port_from_back]) rotate([90,0,0]) plug_mount_cut(rack_grip+1);
    }
    rack_fingers(flexed);
}

module m5_hardware(length, wire, check=false) {
    translate([port_x,floor_z,port_from_back]) rotate([90,0,0]) {
        color("#32b4a1") translate([0,0,key_z+(check ? eps : 0)]) m5_key();
        color("#9edcd7") translate([0,0,key_z+key_t]) spacer(stack_h);
        usb_reference(check ? eps : 0);
        color("#f8ac49") {
            translate([0,0,exit_z-boot_h]) cylinder(d=boot_d,h=boot_h);
            translate([0,0,floor_z-length]) cylinder(d=wire,h=length-floor_z+exit_z);
        }
    }
}
