use <m5-dock.scad>
use <../tbeam-supreme.scad>
// Clikka 19-inch 1U radio shelf. MIT. Millimetres.
// +Y into the rack. Printed parts sit on Z=0. Assembly origin at front centre.
/* [View] */
part = "assembly"; // [assembly,kobra-plate,half-left,half-right,frame-left,frame,frame-right,tray-m5,tray-tbeam,trays,detail,m5-detail,m5-key,keys,mounts,wedges,case-clip,ear-test,rail-detail,joint-detail]
split = "halves"; // [halves,bays]
layout = "MTMTMT"; // M = M5, T = enclosed T-Beam, - = empty.
show_devices = true;
show_cables = true;
pull_out = 0; // [0:1:6] Pull the M5 alone or the entire T-Beam tray.

/* [Case fit] */
case_gap = 0.5; // At each locating face.
m5_width = 52.2; // Verify with zeroed calipers.
m5_length = 82; // Body only. Antenna and knob face forward.
m5_port = 10.9; // Height above the rear face with screen up.
m5_grip = 25; // Body exposed in front of the rack, excluding antenna.
m5_gap = 0.35; // Per side in the tapered dock.
tbeam_width = 46.6;
tbeam_length = 110.6;
tbeam_height = 38.1;

/* [Slide fit] */
slide_gap = 0.3; // Horizontal and vertical running clearance.
snap = 0.8; // Inward deflection to release a tray.
lead_d = 4; // Preview USB leads, one per tray.

/* [Printed joints and square-hole rack rails] */
join_gap = 0.2; // Per face around the H keys and tongues.
rail_hole = 9.5; // Measure the bare square hole.
rail_t = 2; // Measure the metal rail thickness.
pin_gap = 0.2; // Lateral pin and wedge clearance.
wedge_adjust = 0; // [-0.3:0.05:0.3] Thickness correction for a trial print.

/* [Hidden] */
$fn = 40;
e = 0.02;
n = 6;
pitch = 73;
rack_w = 482.6;
hole_pitch = 465.1;
hole_dz = 31.75;
H = 43.6;
W = pitch/2;
ear = (rack_w-n*pitch)/2;
// Keep the T-Beam within the 25 mm projection of the M5 body. Its
// straight plug can occupy the beam opening and exit without a bend.
start = -20;
tail_y = start+tbeam_length;
m5_stop = m5_length-m5_grip;
tray_l = ceil(max(96,tail_y+case_gap+3+1.5,m5_stop+34));
beam = 18; // 13.2 mm wide rear key plus clearance and two walls.
beam_front = tray_l+2;
D = beam_front+beam;
usb_x = -7.48;
plug_extension = 18; // Beyond the case face, plus 2.65 mm inside the case.
boot_length = 12;
boot_dia = 7;
rail = 30;
edge = 31.9;
deck = 1.5;
plate = 2.2;
seat = deck+plate;
usb_z = seat+tbeam_usb_height();
// The existing rear passage stays centred 25.85 mm above the tray.
// The measured socket sits 0.65 mm higher within this 10 mm passage.
passage_z = seat+25.85;
m5_bed = plate+8;
m5_axis = deck+m5_bed+m5_port;
ink = "#253848";
blue = "#406485";
mint = "#36c6ae";
amber = "#f8ac49";
include <joints.scad>
function bay(i) = (i-(n-1)/2)*pitch;
assert(len(layout)==n, "Use six tray codes");
for(k=[0:n-1]) assert(layout[k]=="M" || layout[k]=="T" || layout[k]=="-");
assert(case_gap>=0.25 && case_gap<=0.8);
assert(slide_gap>=0.15 && slide_gap<=0.5 && snap>=0.4 && snap+slide_gap<1.55);
assert(seat+tbeam_height < H, "T-Beam case exceeds rack height");
assert(m5_width/2+case_gap+2 < rail && tbeam_width/2+case_gap+2 < rail);
assert(start+tbeam_length+case_gap+3 < tray_l);
assert(m5_stop>=56.5 && m5_stop+34<=tray_l && m5_grip>=16,
       "Keep the receiver behind the flex tabs and the radio within reach");
assert(m5_gap>=0.2 && m5_gap<=0.65);
assert(m5_axis-lead_d/2>11 && m5_axis+lead_d/2<H-11);
assert(deck+m5_bed+m5_dock_height(m5_port) < H, "M5 receiver and key must fit in 1U");
assert(beam>=18 && tail_y+plug_extension<=D);
assert(lead_d>0 && lead_d<=5);
assert(usb_z+5 < H);
assert(abs(usb_z-passage_z) + max(7,boot_dia)/2 < 5);
assert(n*pitch<450 && rack_w/2-hole_pitch/2>6 && H<44.45);

module box(x1,x2,y1,y2,z1,z2) {
    translate([x1,y1,z1]) cube([x2-x1,y2-y1,z2-z1]);
}
module along(x,y,z,d,l) {
    translate([x,y,z]) rotate([-90,0,0]) cylinder(d=d,h=l);
}
module rounded(w,d,r,h) {
    linear_extrude(h) offset(r) square([w-2*r,d-2*r],center=true);
}

// One repeatable open-top frame. The two outer prints include the rack ears.
// A joint only appears at a boundary between separately printed parts.
module frame(end=0, joint=undef) {
    difference() {
        union() {
            for(s=[-1,1]) scale([s,1,1]) box(rail,W,0,D,0,H);
            for(y=[0,39,tray_l-10]) box(-W,W,y,y+10,0,deck);
            box(-W,W,D-beam,D,0,H);
            if(end!=1 && (is_undef(joint) || joint==1))
                translate([W,0,0]) tongues();
            if(end!=0) scale([end,1,1]) {
                box(W-e,W+ear,0,ear_t,0,H);
                // Inside the rack aperture, reinforce the ear root.
                linear_extrude(H) polygon([[W-e,ear_t-1],[W+4,ear_t-1],
                    [W+4,38],[W-e,84]]);
            }
        }
        for(s=[-1,1]) scale([s,1,1]) {
            // Captured edge rail with a self-supporting 45-degree roof.
            translate([0,tray_l+0.6,0]) rotate([90,0,0])
                linear_extrude(tray_l+0.6+e) polygon([
                    [rail-e,deck],[edge+slide_gap,deck],
                    [edge+slide_gap,seat+slide_gap],
                    [rail-e,seat+slide_gap+edge+slide_gap-rail+e]
                ]);
            box(edge-e,edge+slide_gap+snap+0.4,3.5,10,deck,seat+slide_gap+0.1);
            if(s!=end && (is_undef(joint) || s==joint))
                translate([W,0,0]) {
                    seam_keys(true);
                    if(s==-1) mirror([1,0,0]) tongues(join_gap);
                }
        }
        if(end!=0) translate([end*(hole_pitch/2-(n-1)*pitch/2),0,0]) pin_holes(pin_gap);
        // Offset the crown toward the T-Beam's jack. Maintain a straight
        // 16 x 10 mm corridor through the beam, including above the plug.
        translate([0,D+e,0]) rotate([90,0,0]) linear_extrude(beam+2*e)
            polygon([[-20,9],[18,9],[18,25],[8,H-9],[-15.5,H-9],[-20,27]]);
    }
}

// The two three-bay prints have a single keyed seam.
module rack_half(side) {
    union() for(i=[0:n/2-1])
        translate([side*(i+0.5)*pitch,0,0])
            frame(i==n/2-1 ? side : 0, i==0 ? -side : 0);
}

module kobra_plate() {
    gap = 20;
    assert(rack_w/4+lug/2 < 130 && 2*D+gap <= 420 && H <= 500);
    for(side=[-1,1])
        color(side<0 ? blue : mint)
            translate([-side*rack_w/4-lug/2,side*(D+gap)/2-D/2,0]) rack_half(side);
    // Print all chassis connectors in the margins of the same 420 mm bed.
    color(amber) {
        translate([-173,-9,0]) key_set();
        translate([148,-45,0]) mount_set();
    }
}

// Two skids support the M5 back. The open centre and overhanging body
// allow a grip above and below the radio without touching its controls.
module m5_cradle() {
    // The low guides centre the radio before its foot reaches the pocket.
    // Flare both the width and the floor at the mouth. Keep the spring slots free.
    inner = m5_width/2+m5_gap+0.15;
    guide_end = m5_stop-m5_pocket_depth()+1;
    for(side=[-1,1]) scale([side,1,1]) difference() {
        hull() {
            box(17,27,0,guide_end,plate-e,m5_bed-3);
            box(17,29.3,0,guide_end,m5_bed,m5_bed+5);
        }
        hull() {
            box(12,inner+1.5,-e,0,m5_bed-2,m5_bed+6);
            box(12,inner,6,guide_end+1,m5_bed,m5_bed+6);
        }
    }
    translate([0,m5_stop,m5_bed])
        m5_receiver(m5_width,m5_port,m5_bed-plate+e,m5_gap);
}

// The M5 catches have square front faces to resist USB withdrawal. Squeeze
// both paddles only for tray changes. The T-Beam keeps its original catches.
module tray(t=false, released=false) {
    half = tbeam_width/2+case_gap;
    tail = start+tbeam_length+case_gap;
    sy = clip_y;
    difference() {
        union() {
            box(-edge,edge,0,tray_l,0,plate);
            if(t) {
                box(-26.5,26.5,start-5,1,0,plate);
                box(-25,25,start-5,start-case_gap,0,8);
            }
            else m5_cradle();
            for(s=[-1,1]) scale([s,1,1]) {
                box(edge-2.5,edge,-10,1,0,plate);
                box(edge-2.5,edge+1.2,-10,-1,0,8);
                if(!released) linear_extrude(plate) polygon([[edge-e,4],[edge+slide_gap+snap,t ? 5 : 4],
                                                           [edge+slide_gap+snap,7],[edge-e,9.5]]);
                if(t) {
                    box(half-10,half-3,tail,tail+3,plate-e,plate+5);
                    for(y=[-13,44,tail-10])
                        box(half,half+2,y,y+8,plate-e,plate+5);
                }
            }
        }
        for(s=[-1,1]) scale([s,1,1]) {
            box(edge-4.5,edge-2.5,-e,39,-e,plate+e);
            if(t) {
                box(clip_inner-0.25,clip_inner+4.6,sy-3,sy+3,-e,plate+e);
                box(clip_inner-2.2,clip_inner,sy-3,sy+3,-e,1.25);
            }
        }
        if(t) {
            // Leave a centre spine, side bands and transverse lands under the case.
            for(y=[-8,12,32,52,82],s=[-1,1])
                translate([s*12,y,-e]) rounded(18,11,3,plate+2*e);
            translate([0,start-5-e,4]) rotate([90,0,0]) mirror([0,0,1])
                linear_extrude(0.65+e) text("T-BEAM",size=4,
                    halign="center",valign="center",font="Liberation Sans:style=Bold");
        } else {
            // Open the centre under the skids and the sides of the USB boss.
            hull() for(y=[0,21]) translate([0,y,-e]) cylinder(r=15,h=plate+2*e);
            for(s=[-1,1]) translate([s*21.6,m5_stop+18,-e])
                rounded(9,23,2,plate+2*e);
        }
    }
}

// The T-Beam preview uses the actual project enclosure, rotated USB end aft.
// The M5 is a reference envelope with a simplified face and forward antenna.
module radio(t) {
    if(t) translate([0,start,seat]) {
        translate([0,57,tbeam_base_height()]) rotate([0,0,90]) {
            // The rack lead's moulding seats all the way against the jack.
            color("#192731") base(through=true);
            color("#36536a") lid(through=true);
            hardware();
            for(x=[0.72,9.02,24.65]) color(mint) translate([x,0,0]) key();
        }
    } else translate([0,-m5_grip,deck+m5_bed]) {
        color("#1b2530") {
            translate([0,m5_length,0]) difference() {
                m5_outline(m5_width,m5_length);
                // Nominal USB-C clearance envelope, not a measured receptacle.
                translate([0,e,m5_port]) rotate([90,0,0]) rounded(8.8,3,1.45,6+e);
            }
            translate([0,m5_length/2-6,20]) rounded(m5_width-2,m5_length-23,5,6.3);
            along(-15,-28,13,11,29);
            along(15,-10,13,14,11);
        }
        color("#a8c0c2") translate([0,34,26.3]) rounded(31,36,2,0.5);
        color(ink) translate([0,37,26.8]) linear_extrude(0.2)
            text("M5",size=8,halign="center",valign="center");
    }
}

module lead(t,check=false) {
    if(t) {
        x = usb_x;
        y = tail_y;
        z = usb_z;
        nose = 2.65-e;
        color("#141d26") {
            translate([x,y+(plug_extension-nose)/2,z]) cube([12,plug_extension+nose,7],center=true);
            along(x,y+plug_extension,z,boot_dia,boot_length);
        }
        color(amber) along(x,y+plug_extension+boot_length,z,lead_d,28);
    } else translate([0,m5_stop,deck+m5_bed])
        m5_hardware(m5_port,D+26-m5_stop,lead_d,check);
}

module loaded(t,travel=0) {
    translate([0,t ? -travel : 0,0]) {
        color(t ? mint : amber) translate([0,0,deck]) tray(t);
        if(t) color(amber) translate([0,0,deck]) seated_clip();
        if(show_cables) lead(t);
    }
    if(show_devices) translate([0,-travel,0]) radio(t);
}

module assembly() {
    if(split=="halves") color(ink) for(side=[-1,1]) rack_half(side);
    for(i=[0:n-1]) translate([bay(i),0,0]) {
        if(split=="bays") color(ink) frame(i==0 ? -1 : i==n-1 ? 1 : 0);
        if(layout[i]!="-") loaded(layout[i]=="T",pull_out==i+1 ? 100 : 0);
    }
    color(blue) for(i=[1:n-1]) if(split=="bays" || i==n/2)
        translate([(i-n/2)*pitch,0,0]) seam_keys();
    for(s=[-1,1]) translate([s*hole_pitch/2,0,0]) {
        color(mint) mount_pins();
        color(amber) seated_wedge();
    }
}

// Check tray changes separately from routine radio removal. Offset intended
// surface contacts by 0.02 mm.
module interference(t) {
    intersection() {
        frame();
        union() for(travel=[0,6,45,100]) translate([0,-travel,0]) {
            translate([0,0,deck+e]) tray(t,travel>0);
            if(t) translate([0,0,deck]) seated_clip();
            radio(t);
            lead(t);
        }
    }
    intersection() {
        translate([0,0,deck]) tray(t);
        union() {
            lead(t,true);
            if(t) {
                translate([0,0,e]) radio(true);
                translate([0,0,deck]) seated_clip();
            }
        }
    }
    if(t) intersection() {
        radio(true);
        union() { lead(true); translate([0,0,deck]) seated_clip(); }
    }
}

// Keep frame, tray, key and cable stationary throughout an M5 withdrawal.
module check_pull() {
    intersection() {
        union() {
            frame();
            translate([0,0,deck]) tray(false);
            lead(false);
        }
        union() for(travel=[0,1,2,3,4,5,6,10,17,30,45,60,100])
            translate([0,-travel-e,e]) radio(false);
    }
}

// A forced 1.5 mm pull on an unreleased tray must hit both front catches.
// Move the two witness solids to Z=0 for the standard mesh validator.
module check_catches() {
    translate([0,0,-deck-e]) intersection() {
        frame();
        translate([0,-1.5,deck+e]) tray(false);
    }
}

// Separate solid intersections keep the two rail faces and removable parts
// independent. The rail is a reference object only.
module check_joints() {
    intersection() {
        union() for(side=[-1,1]) rack_half(side);
        union() { translate([0,0,e]) seam_keys(); for(s=[-1,1]) translate([s*hole_pitch/2,-e,0]) mount_pins(); }
    }
    // Move the right part off the intentional face contact by epsilon.
    intersection() {
        rack_half(-1);
        translate([e,0,0]) rack_half(1);
    }
    intersection() { rail_sample(); mount_pins(); }
    intersection() {
        union() { mount_pins(); rail_sample(); }
        // Exclude the intended contact planes at the rear rail and pin eyes.
        for(lift=[0.1,8,18,34]) translate([0,0.002,0]) seated_wedge(lift,0);
    }
}

// Sweep the larger plug envelope through the tray and frame. The short
// recessed nose is checked at actual size against the case in check-tbeam.
module check_usb() {
    intersection() {
        union() {
            frame();
            translate([0,0,deck]) tray(true);
        }
        box(usb_x-8,usb_x+8,tail_y,D+e,passage_z-5,passage_z+5);
    }
}

// Positive engagement checks. Each shoulder pair should stop a 1 mm
// separation. A 0.1 mm pull on all pins should engage every wedge face.
module check_shoulders() {
    translate([0,0,-key_floor-e]) intersection() {
        translate([-1,0,0]) rack_half(-1);
        translate([0,0,e]) seam_keys();
    }
}

module check_wedge() {
    translate([0,0,1-pin_z[0]]) intersection() {
        translate([0,-0.1,0]) mount_pins();
        seated_wedge(0,0);
        union() for(z=pin_z) box(-5,5,rail_back,rail_back+7,z-1,z+1);
    }
}

module rail_detail() {
    color(ink) ear_sample();
    color("silver") rail_sample();
    color(mint) mount_pins();
    color(amber) seated_wedge(10);
}

module joint_detail() {
    for(s=[-1,1]) color(s<0 ? blue : ink)
        translate([s*(W+4),0,0]) frame(0,-s);
    color(amber) translate([0,0,H+5]) seam_keys();
}

if(part=="assembly") assembly();
else if(part=="keys") key_set();
else if(part=="mounts") mount_set();
else if(part=="wedges") wedges();
else if(part=="case-clip") case_clip();
else if(part=="ear-test") ear_sample();
else if(part=="rail-detail") rail_detail();
else if(part=="joint-detail") joint_detail();
else if(part=="kobra-plate") kobra_plate();
else if(part=="half-left") rack_half(-1);
else if(part=="half-right") rack_half(1);
else if(part=="frame") frame();
else if(part=="frame-left") frame(-1);
else if(part=="frame-right") frame(1);
else if(part=="tray-m5") tray(false);
else if(part=="m5-key") m5_key();
else if(part=="tray-tbeam") tray(true);
else if(part=="trays") for(i=[0:1]) translate([i*pitch,0,0]) loaded(i==1);
else if(part=="detail") {
    color(ink) frame();
    loaded(true,57);
}
else if(part=="m5-detail") {
    color(ink) frame();
    loaded(false,52);
}
else if(part=="check-m5") interference(false);
else if(part=="check-pull") check_pull();
else if(part=="check-catches") check_catches();
else if(part=="check-joints") check_joints();
else if(part=="check-usb") check_usb();
else if(part=="check-wedge") check_wedge();
else if(part=="check-shoulders") check_shoulders();
else if(part=="check-tbeam") interference(true);
else assert(false,"Unknown part");
