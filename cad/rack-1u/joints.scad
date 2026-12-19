// Printed connectors for rack.scad. All coordinates in mm.
// Three narrow keys along the divider plus a wide key across the rear beam.
lug = 3.4;
lug_starts = [24,60];
key_floor = 8;
key_h = H-key_floor-0.5;
key_y = [12,48,84,D-beam/2];
ear_t = 12;
pin_w = rail_hole-0.9;
pin_h = rail_hole-1.1;
pin_z = [H/2-hole_dz/2,H/2,H/2+hole_dz/2];
bar_w = 4.4;
bar_top = pin_z[2]+pin_h/2;
bar_low = pin_z[0]-pin_h/2;
bar_cap = 1.5;
rail_back = ear_t+rail_t;
slope = 0.04; // 1:25 taper. Flat face bears on the back of the rail.
function wedge_d(z) = 3.6 + (z-bar_low)*slope;
pin_end = rail_back+wedge_d(bar_top)+5;
clip_y = start+91;
clip_inner = tbeam_width/2+case_gap+0.35;
clip_top = plate+tbeam_height+0.2;

assert(join_gap>=0.1 && join_gap<=0.4);
assert(abs(wedge_adjust)<=0.3);
assert(pin_gap>=0.12 && pin_gap<=0.35);
assert(rail_hole>=9 && rail_hole<=9.6 && rail_t>=1 && rail_t<=4);
assert(bar_top+bar_cap<H && pin_w-bar_w-2*pin_gap>=3);
assert(clip_top+deck+1.4<=H && clip_inner+4.6<rail);
assert(4.4+join_gap < W-rail-1.5 && lug+join_gap < W-rail-2);

// Parallel shoulders resist separation without camming the halves apart.
// Small fillets at the changes of section soften the inside corners.
module key_plan(rear) {
    x = rear ? 13 : 4.4;
    y = rear ? 6.6 : 9;
    waist = rear ? 4.25 : 6;
    neck = rear ? 7 : 2.25;
    offset(r=0.55,$fn=16) offset(delta=-1.1) offset(r=0.55,$fn=16)
        polygon([[-x,-y],[-neck,-y],[-neck,-waist],[neck,-waist],[neck,-y],
                 [x,-y],[x,y],[neck,y],[neck,waist],[-neck,waist],[-neck,y],[-x,y]]);
}

module joint_key(rear=false,cut=false) {
    if(cut)
        linear_extrude(H-key_floor+e) offset(delta=join_gap) key_plan(rear);
    else
        linear_extrude(key_h) key_plan(rear);
}

module seam_keys(cut=false) {
    for(i=[0:3]) translate([0,key_y[i],key_floor]) joint_key(i==3,cut);
}

// 45 degree flanks print without a flat unsupported underside. The tongue
// takes vertical shear, leaving the keys to stop horizontal separation.
module tongues(gap=0) {
    for(y=lug_starts) translate([0,y+12+gap,0]) rotate([90,0,0])
        linear_extrude(12+2*gap) offset(delta=gap)
            polygon([[-e,8],[lug,8+lug],[lug,H-4-lug],[-e,H-4]]);
    // Two long lower lands transfer shear along the bottom of the split,
    // clear of the key sockets above and both tray grooves on the sides.
    for(y=[5,D/2+5]) translate([0,y+D/2-10+gap,0]) rotate([90,0,0])
        linear_extrude(D/2-10+2*gap) offset(delta=gap)
            polygon([[-e,1.4],[1.9,3.35],[1.9,4.65],[-e,6.6]]);
}

module pin_holes(clearance) {
    for(z=pin_z)
        box(-pin_w/2-clearance,pin_w/2+clearance,-e,ear_t+e,
            z-pin_h/2-clearance,z+pin_h/2+clearance);
}

// Each eye has the same slope as the key at its installed height. The
// small end passes through the larger upper eyes during insertion. Index
// dimples on the top of the head count from the bottom of the rack unit.
module rail_pin(i) {
    z0 = pin_z[i]-pin_h/2;
    difference() {
        linear_extrude(pin_h) polygon([
            [-8,-5],[8,-5],[8,0],[pin_w/2,0],[pin_w/2,pin_end-1],
            [pin_w/2-1,pin_end],[1-pin_w/2,pin_end],
            [-pin_w/2,pin_end-1],[-pin_w/2,0],[-8,0]
        ]);
        // XY in the profile becomes YZ in the pin.
        translate([-bar_w/2-pin_gap,0,0]) rotate([90,0,90])
            linear_extrude(bar_w+2*pin_gap) polygon([
                [rail_back-0.6,-e],[rail_back+wedge_d(z0-e),-e],
                [rail_back+wedge_d(z0+pin_h+e),pin_h+e],[rail_back-0.6,pin_h+e]
            ]);
        for(j=[0:i]) translate([(j-i/2)*3,-2.5,pin_h-0.6])
            cylinder(d=1.6,h=0.6+e,$fn=16);
    }
}

// Print on its side, with the whole wedge contour on the bed. At full
// travel, nominal bearing is face-to-face. Tune only the wedge pair for
// printer variation. The shoulder projects away from the metal rail.
module rail_wedge(adjust=wedge_adjust) {
    h = bar_top-bar_low;
    linear_extrude(bar_w) polygon([
        [0,0],[wedge_d(bar_low)+adjust-0.8,0],
        [wedge_d(bar_low+1)+adjust,1],[wedge_d(bar_top)+adjust,h],
        [9,h],[9,h+bar_cap],[0,h+bar_cap]
    ]);
}

module mount_pins() {
    for(i=[0:2]) translate([0,0,pin_z[i]-pin_h/2]) rail_pin(i);
}
module seated_wedge(lift=0, adjust=wedge_adjust) {
    translate([-bar_w/2,rail_back,bar_low+lift]) rotate([90,0,90]) rail_wedge(adjust);
}

module ear_sample() {
    difference() {
        box(-9,9,0,ear_t,0,H);
        pin_holes(pin_gap);
    }
}

module rail_sample() {
    translate([0,ear_t,0]) difference() {
        box(-8,8,0,rail_t,0,H);
        for(z=pin_z) box(-rail_hole/2,rail_hole/2,-e,rail_t+e,
                          z-rail_hole/2,z+rail_hole/2);
    }
}

// Print the arch on one edge. Spread the feet through the tray slots,
// then let them return into recesses clear of the sliding surface.
module case_clip() {
    linear_extrude(5.2) union() {
        translate([-clip_inner-2,clip_top]) square([2*clip_inner+4,1.4]);
        for(s=[-1,1]) scale([s,1]) translate([clip_inner,0])
            polygon([[-1.7,0.2],[2,0.2],[2,clip_top+0.2],[0,clip_top+0.2],
                     [0,1.15],[-1.7,1.15]]);
    }
}

module seated_clip() {
    translate([0,clip_y+2.6,0]) rotate([90,0,0]) case_clip();
}

module key_set() {
    for(x=[-12,0,12]) translate([x,0,0]) joint_key();
    translate([0,21,0]) joint_key(true);
}

module wedges() {
    for(y=[0,48]) translate([0,y,0]) rail_wedge();
}

module mount_set() {
    for(x=[0,20], i=[0:2]) translate([x,i*35,0]) rail_pin(i);
    translate([33,0,0]) wedges();
}
