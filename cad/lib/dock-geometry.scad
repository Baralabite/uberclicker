// Included by ../charging-dock.scad. Change dimensions there.
$fn = 48;
eps = 0.02;
port_y = device_d/2 - port_from_back;
pocket_w = device_w + 2*clearance;
pocket_d = device_d + 2*clearance - depth_trim;
spring_entry = device_w/2+0.45;
preload = spring_arrow-(spring_entry-device_w/2);
spring_active = spring_enabled && pocket_depth >= 18;
spring_root = 6;
spring_tip = min(spring_thickness,1.2);
spring_contact = pocket_depth-spring_ramp;
spring_slot = 0.65;
spring_relief = 3.7;
spring_travel = clearance+preload;
spring_tip_travel = spring_active ? spring_travel*(pocket_depth-spring_root)/(spring_contact-spring_root) : 0;
// Leave a web between opposing spring windows without thickening outside walls.
pitch = pocket_w + (spring_active ? max(wall,2*spring_relief+1) : wall);
block_w = (bays-1)*pitch + pocket_w + 2*(wall-side_trim);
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
       part == "key-clearance" || part == "body-clearance" || part == "spring-clearance", "Unknown part");
assert(bays == 1 || bays == 2, "Choose one or two bays");
assert(0 < bottom_d && bottom_d <= middle_d && middle_d <= device_d);
assert(0 < middle_h && middle_h < full_h && full_h < device_h);
assert(rear_inset >= 0 && rear_inset <= device_d-bottom_d);
assert(rear_inset_h > 0 && rear_inset_h <= full_h);
assert(rear_inset/rear_inset_h <= (middle_d-bottom_d)/middle_h &&
       (rear_inset_h <= middle_h || rear_inset/rear_inset_h <= (device_d-middle_d)/(full_h-middle_h)),
       "Keep both taper faces opening toward the rim");
assert(corner_r > 0 && corner_r < min(device_w,bottom_d)/2);
assert(clearance >= 0 && lead_in >= 0 && lead_in < pocket_depth && wall-2*lead_in >= 2);
assert(side_trim >= 0 && side_trim <= 1 && wall-side_trim-lead_in >= 1,
       "Leave at least 1 mm of rim at the outside walls and fit coupon");
assert(depth_trim >= 0 && depth_trim < 2*clearance);
assert(!spring_active || (spring_ramp >= spring_arrow && spring_ramp < spring_contact-spring_root-1 &&
       preload >= 0 && spring_thickness >= 0.8 && spring_width >= 4 &&
       spring_width+2*spring_slot <= bottom_d-2*corner_r && wall-side_trim >= spring_relief+1 &&
       spring_entry+spring_tip+spring_tip_travel < pocket_w/2+spring_relief &&
       spring_entry+spring_thickness+spring_travel < pocket_w/2+spring_relief),
       "Leave room for the spring fingers to bend and for a wall between bays");
assert(pocket_depth <= lower_body_h && lower_body_h < device_h, "Keep the rim below the screen");
assert(base_scale >= 1 && outer_r > 0 && outer_r <= wall);
assert(plug_clearance > 0 && tip_clearance > 0 && plug_body_h > 0 && min(metal_d,metal_w) > 0.8 && metal_d <= metal_w);
assert(plug_protrusion > 0 && plug_protrusion < pocket_depth && metal_h-plug_protrusion >= 0.6-eps,
       "Leave a printable ledge above the overmould");
assert(abs(port_x)+track_half+detent+2 < device_w/2);
assert(abs(port_y-section_y(0))+metal_d/2+tip_clearance < bottom_d/2);
assert(metal_w+2*tip_clearance < plug_w && metal_d+2*tip_clearance < plug_d,
       "The plug body must retain a shoulder around the enlarged opening");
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
function depth_at(h) = h <= middle_h ? bottom_d+(middle_d-bottom_d)*h/middle_h :
    h < full_h ? middle_d+(device_d-middle_d)*(h-middle_h)/(full_h-middle_h) : device_d;
function rear_at(h) = device_d/2-rear_inset*max(0,1-h/rear_inset_h);
function section_y(h) = rear_at(h)-depth_at(h)/2;

module base_hull(w,d,r,h) {
    hull() for(x=[-w/2+r,w/2-r],y=[-d/2+r,d/2-r])
        translate([x,y,0]) cylinder(r=r,h=h);
}

// Join matching vertices on adjacent rounded rectangles. The independent
// rear taper introduces a closely spaced station, so make a continuous mesh
// instead of overlapping almost-coplanar hulls there.
module profile(gap, height, flare=0, w=device_w, depth_trim=0) {
    case_heights = rear_inset_h < middle_h ? [rear_inset_h,middle_h,full_h] :
                   rear_inset_h > middle_h && rear_inset_h < full_h ? [middle_h,rear_inset_h,full_h] :
                   [middle_h,full_h];
    stations = concat([0],
        [for(h=case_heights) if(h < height-flare) h],
        flare > 0 ? [height-flare] : [],
        [for(h=case_heights) if(h > height-flare && h < height) h],
        [height,height+eps]);
    steps = max(2,round($fn/4));
    ring_size = 4*(steps+1);
    points = [for(z=stations) let(h=min(z,height), d=depth_at(h)-depth_trim,
        r=corner_r+gap+max(0,h-(height-flare)))
        for(c=[0:3], j=[0:steps]) let(angle=90*c+90*j/steps,
            x=(c==0 || c==3 ? 1 : -1)*(w/2-corner_r),
            y=(c<2 ? 1 : -1)*(d/2-corner_r)+section_y(h))
            [x+r*cos(angle),y+r*sin(angle),z]];
    top = (len(stations)-1)*ring_size;
    faces = concat([[for(j=[0:ring_size-1]) j]],
        [for(i=[0:len(stations)-2],j=[0:ring_size-1]) let(a=i*ring_size+j,
            b=i*ring_size+(j+1)%ring_size) [a,a+ring_size,b+ring_size,b]],
        [[for(j=[ring_size-1:-1:0]) top+j]]);
    polyhedron(points=points,faces=faces,convexity=5);
}

// Each spring is fixed near the pocket floor and floats in an open-top slot.
// The inner peak applies preload; the upper ramp guides the case onto it.
module spring_windows() {
    if(spring_active) for(side=[-1,1]) scale([side,1,1])
        translate([device_w/2-preload-eps,-spring_width/2-spring_slot,spring_root])
            cube([spring_travel+spring_relief+2*eps,spring_width+2*spring_slot,
                  pocket_depth-spring_root+eps]);
}

module spring_fingers(flexed=false) {
    root_x = pocket_w/2+0.06; // Overlap the wall below the cut without a coincident edge.
    // Blend the loaded end into the wall, keeping the inner curve outside the case.
    inner_r = min(0.35,clearance);
    root_radius = min(0.6,spring_relief-spring_thickness-0.1);
    outer_x = root_x+spring_thickness;
    contact_x = device_w/2-preload+(flexed ? spring_travel : 0);
    entry_x = spring_entry+(flexed ? spring_tip_travel : 0);
    if(spring_active) for(side=[-1,1]) scale([side,1,1])
        translate([0,spring_width/2,0]) rotate([90,0,0])
            linear_extrude(spring_width) polygon([
                [root_x-inner_r,spring_root-1],
                for(a=[0:10:90]) [root_x-inner_r+inner_r*sin(a),spring_root+inner_r*(1-cos(a))],
                [contact_x+spring_arrow,spring_contact-spring_ramp],
                [contact_x,spring_contact], [entry_x,pocket_depth],
                [entry_x+spring_tip,pocket_depth],
                [contact_x+spring_thickness+spring_arrow,spring_contact],
                for(a=[90:-10:0]) [outer_x+root_radius*(1-sin(a)),spring_root+root_radius*(1-cos(a))],
                [outer_x+root_radius,spring_root-1]
            ]);
}

module tip_cut() {
    translate([0,0,-eps])
        base_hull(metal_w+2*tip_clearance,metal_d+2*tip_clearance,
                  metal_d/2+tip_clearance-eps,metal_h+2*eps);
}

// In port coordinates. Both the desktop dock and the horizontal rack insert
// use this shoulder, fork track and plug well.
module plug_mount_cut(track_rear=rear_y) {
    translate([-well_w/2,-well_d/2,-eps]) cube([well_w,well_d,shoulder_z+eps]);
    translate([0,0,shoulder_z-shroud_inset]) shroud_cut();
    key_track(track_rear);
}

// Recess the label normal to the sloped, screen-facing wall at -Y.
module front_mark() {
    // A recessed pointer stays visible when looking straight down.
    lip = (wall-lead_in)/2;
    translate([0,-block_d/2+lip,block_h-0.6])
        linear_extrude(0.6+eps) polygon([[-4,lip*0.65],[4,lip*0.65],[0,-lip*0.65]]);
    slope = atan((base_d-block_d)/(2*(block_h-2*eps)));
    translate([0,-(base_d+block_d)/4,block_h/2])
        rotate([90-slope,0,0]) translate([0,0,-0.8])
            linear_extrude(0.8+eps)
                text("FRONT",size=6,spacing=1.15,halign="center",valign="center",
                     font="Liberation Sans:style=Bold");
}

module pocket_cut() {
    profile(clearance,pocket_depth,lead_in,depth_trim=depth_trim);
    spring_windows();
}

module dock_body() {
    difference() {
        hull() {
            base_hull(base_w,base_d,outer_r*base_scale,eps);
            translate([0,0,block_h-eps]) base_hull(block_w,block_d,outer_r,eps);
        }
        for(i=[0:bays-1]) translate([bay_x(i),0,0]) {
            front_mark();
            translate([0,0,floor_z]) pocket_cut();
            translate([port_x,port_y,0]) {
                plug_mount_cut();
                cable_channel_cut();
            }
        }
    }
}

// Plan view, +Y towards the user inserting the fork from the rear.
// The pockets let the arms spring out only once the key is fully home.
module key_track(track_rear=rear_y) {
    translate([0,0,key_z]) linear_extrude(track_top-key_z) {
        translate([-track_half,tip_y-key_clearance])
            square([2*track_half,track_rear-tip_y+key_clearance+eps]);
        for(side=[-1,1]) scale([side,1]) translate([track_half-eps,tip_y-key_clearance])
            square([detent+key_clearance+eps,bump_y+1.4-tip_y+2*key_clearance]);
    }
    // At the crossing a bridge would end in mid-air against the well.
    // Taper back to the plug width at 45 degrees on these two sides.
    hull() for(half=[track_half-eps,well_w/2-eps])
        translate([-half,-well_d/2,track_top+track_half-half-3*eps])
            cube([2*half,well_d,eps]);
}

module key(grip=grip_y) {
    linear_extrude(key_t) {
        for(side=[-1,1]) scale([side,1]) polygon([
            [fork_half,tip_y+1], [fork_half+1,tip_y],
            [key_half-0.7,tip_y], [key_half+key_clearance+detent,bump_y],
            [key_half,bump_y+1.4], [key_half,grip+1], [fork_half,grip+1]
        ]);
        // The wider lip stays outside the rear face for finger removal.
        hull() for(x=[-key_half,key_half])
            translate([x,grip+2]) circle(r=2);
        translate([-key_half,grip-3]) square([2*key_half,5]);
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

module dock(flexed=false) {
    union() {
        dock_body();
        for(i=[0:bays-1]) {
            translate([bay_x(i)+port_x,port_y,0]) cable_tabs();
            translate([bay_x(i),0,floor_z]) spring_fingers(flexed);
        }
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

// Bridge the short sides first, then span between them before rounding the
// shell opening. Each step is one 0.2 mm layer so no perimeter starts in air.
module shroud_cut() {
    w = socket_w+2*shroud_margin;
    d = socket_d+2*shroud_margin;
    slot_w = metal_w+2*tip_clearance;
    slot_d = metal_d+2*tip_clearance;
    step = 0.2;
    assert(shroud_margin >= plug_clearance && shroud_inset > 0 && floor_z-shoulder_z >= 3*step-eps);
    assert(abs(port_y-section_y(0))+d/2 < bottom_d/2);
    translate([0,0,-eps]) base_hull(w,d,1,shroud_inset+eps);
    for(i=[0,1]) let(span = i == 0 ? d : slot_d)
        translate([-slot_w/2,-span/2,-eps])
            cube([slot_w,span,shroud_inset+(i+1)*step+eps]);
    tip_cut();
}

module coupon() {
    t = floor_z-shoulder_z+shroud_inset;
    union() {
        difference() {
            base_hull(pocket_w+2*(lead_in+2-side_trim),pocket_d+2*(lead_in+2),outer_r,t+pocket_depth);
            translate([0,0,t]) pocket_cut();
            translate([port_x,port_y,0]) shroud_cut();
        }
        translate([0,0,t]) spring_fingers();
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
    dock(true);
    union() for(i=[0:bays-1]) translate([bay_x(i),0,floor_z+eps]) profile(0,device_h);
}
if(part == "spring-clearance") intersection() {
    dock_body();
    union() for(i=[0:bays-1]) translate([bay_x(i),0,floor_z]) intersection() {
        spring_fingers(true);
        translate([-block_w,-block_d,spring_root+eps]) cube([2*block_w,2*block_d,pocket_depth]);
    }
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
