// Imported with 'use' from rack.scad. Keep the desktop parameters local to
// this file, including the relative heights of the plug, spacer and key.
include <../charging-dock.scad>

// The compact rack key keeps its grip and the deeper USB axis within 1U.
rack_grip = 14;
function m5_dock_height(port) = max(device_d+3,port+rack_grip+4);
function m5_pocket_depth() = pocket_depth;

module m5_key() {
    key(rack_grip);
}

// Origin at the M5 end stop on the device's full-depth back plane.
// The back faces down. The key slides down from above the horizontal plug.
module m5_outline(w, h=device_h, gap=0, flare=0) {
    translate([0,0,device_d/2]) mirror([0,0,1]) rotate([90,0,0])
        profile(gap,h,flare,w);
}

module m5_receiver(w,port,base_h,gap) {
    half = 29.3;
    crown = device_d + 3;
    // Keep the connector boss below the shared key's removal grip.
    boss_crown = min(crown,port+rack_grip-0.6);
    assert(w/2+gap+lead_in+1 <= half, "Leave material around the entry flare");
    assert(port+tip_y-key_clearance+base_h > 2, "Key cuts the tray floor");
    assert(port+rack_grip > boss_crown, "Key grip must clear the top");
    difference() {
        union() {
            // A short full-width stop takes insertion loads on the case.
            translate([-half,-pocket_depth,-base_h])
                cube([2*half,pocket_depth+4,crown+base_h]);
            // Only the connector boss has to extend to the back of the key.
            translate([-15,3,-base_h]) cube([30,30,boss_crown+base_h]);
        }
        m5_outline(w,pocket_depth,gap,lead_in);
        // Relieve the deeper mouth for the raised screen face while keeping
        // the side returns that guide the radio before USB contact.
        translate([-w/2+4,-pocket_depth-eps,device_d/2])
            cube([w-8,pocket_depth+eps,device_d]);
        if(pocket_depth > 17)
            translate([-w/2+0.6,-pocket_depth-eps,device_d/2])
                cube([w-1.2,pocket_depth-17+eps,device_d]);
        translate([0,floor_z,port]) rotate([90,0,0]) plug_mount_cut(rack_grip+1);
    }
}

module m5_hardware(port, length, wire, check=false) {
    translate([0,floor_z,port]) rotate([90,0,0]) {
        color("#32b4a1") translate([0,0,key_z+(check ? eps : 0)]) m5_key();
        color("#9edcd7") translate([0,0,key_z+key_t]) spacer(stack_h);
        usb_reference(check ? eps : 0);
        color("#f8ac49") {
            translate([0,0,exit_z-boot_h]) cylinder(d=boot_d,h=boot_h);
            translate([0,0,floor_z-length]) cylinder(d=wire,h=length-floor_z+exit_z);
        }
    }
}
