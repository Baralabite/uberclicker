// Shells A2, PCB A1. Local XY = PCB CAD coordinates. PCB top is Z0. Millimetres.
part="pair";                 // pair, front, rear, door, next, back, motion, laser
model="tx";
optics=false;                // intentionally blind by default
$fn=64;
function pcbw(tx)=tx?36:54;
function pcbl(tx)=tx?106:84;
// Extra length at the antenna end only. Preserve all PCB and USB datums.
function extension(tx)=tx?8:0;
function axes(tx)=tx?[7.8,28.2]:[12,42];
function ceiling(tx)=tx?6.5:10.5;
function base(tx)=tx?-19:-16;
function buttons(tx)=tx?[[18,19,5,0],[18,39,9,1],[18,58,5.5,2]]:
                         [[46,44,4,1],[7,44,4,2]];
ink="#212830"; edge="#37424d"; key="#11181f"; lime="#c7ef49";
module rounded(w,l,r,h) {
    linear_extrude(h) offset(r=r) square([w-2*r,l-2*r],center=true);
}
module blank(tx,z1,z2,up){
    w=pcbw(tx); l=pcbl(tx);
    translate([w/2,(l-extension(tx))/2,0]) hull(){
        for(i=[0:5]) let(a=i*18, d=2.6*(1-cos(a)),delta=2.6*(1-sin(a)))
            translate([0,0,up?z2-.05-delta:z1+delta])
                rounded(w+8-2*d,l+8+extension(tx)-2*d,8-d,.05);
        translate([0,0,up?z1:z2-.05]) rounded(w+8,l+8+extension(tx),8,.05);
    }
}
module screwPts(tx){
    for(x=[3,pcbw(tx)-3],y=[3,pcbl(tx)-3])translate([x,y,0])children();
}
// A1. Shell nose is 1.00 beyond the board edge. Land from +0.35 to +1.35.
// Outer relief leaves only 0.35 mm between the shell face and plug recess.
module port(tx){
    translate([pcbw(tx)/2,pcbl(tx),1.655])rotate([90,0,0]){
        translate([0,0,-6])rounded(10,4.4,1.92,8);
        translate([0,0,-6])rounded(16,9.5,2,4.65);
    }
}
module bezel(tx){
    translate([pcbw(tx)/2-9,pcbl(tx)+.35,-1.6])cube([18,1.9,8.0]);
}
module light(tx){
    if(tx) translate([11,10])children();
}
module marking(id,r){
    if(id==0 && !optics) {
        // Cursor distinguishes the motion-only SKU by touch and sight.
        polygon([[-2.7,-3.3],[3.4,.15],[.85,.7],[2,3], [.65,3.6],[-.6,1.2],[-2.35,2.95]]);
    } else if(id==0) {
        circle(1);
        for(a=[0:45:315])rotate(a)translate([2.4,0])square([1.55,.65],center=true);
    } else scale([id==1?1:-1,1]) scale(r/9)
        polygon([[-2,-4.6],[3,0],[-2,4.6],[-3.4,3.1],[.1,0],[-3.4,-3.1]]);
}
module cap(tx,b,display=false){
    r=b[2]; id=b[3]; t=ceiling(tx);
    z=t+(id==0?2.25:id==1?3.65:3);
    color(id==1&&tx?lime:key) difference(){
        union(){
            // Underside land constrained by the switch height. 0.20 flange clearance.
            translate([0,0,1.6]) cylinder(r1=1.15,r2=2.1,h=t-2.6);
            translate([0,0,t-1.1]) cylinder(r=r+1,h=.90);
            translate([0,0,t-.3]) cylinder(r=r,h=z-t-.2);
            translate([0,0,z-.51]) cylinder(r1=r,r2=r-.55,h=.51);
        }
        translate([0,0,z-.42]) linear_extrude(1) marking(id,r);
    }
    if(display) color(id==1&&tx?ink:id==0&&optics?"#ff764c":"#f3f2ec")
        translate([0,0,z-.41])linear_extrude(.40)marking(id,r);
}
module logo(){
    mirror([0,1,0]) linear_extrude(.7)
        text("clikka",size=4.4,halign="center",valign="center",font="Helvetica Neue:style=Bold");
}
module front(tx){
    w=pcbw(tx); l=pcbl(tx); t=ceiling(tx);
    color(ink)difference(){
        union(){
            difference(){
                blank(tx,-1.6,t+2,true);
                translate([w/2,(l-extension(tx))/2,-2])rounded(w+4,l+4+extension(tx),4.2,t+2);
            }
            bezel(tx);
            screwPts(tx) cylinder(d=5,h=t+.1);
            if(tx) translate([18,19,t+1.95])cylinder(r1=7.2,r2=6.5,h=1);
            // Motor pocket against the inner face
            if(tx)translate([6.6,25,t-2])difference(){
                cylinder(d=12.8,h=2.1);
                translate([0,0,-.1])cylinder(d=10.7,h=2.4);
                translate([2,-2,-.1])cube([6,4,2.4]);
            }
            light(tx) translate([0,0,1.4]) cylinder(d=4.4,h=t);
        }
        screwPts(tx) translate([0,0,-1])cylinder(d=1.65,h=6.8);
        for(b=buttons(tx))
            translate([b[0],b[1],t-.2])cylinder(r=b[2]+.3,h=5);
        light(tx) translate([0,0,.5])cylinder(d=2.2,h=t+3);
        if(!tx)translate([27,20,t-.2]) rounded(33,21,2,4);
        translate([w/2,tx?85:68,t+1.65])logo();
        translate([w-.5,l-30,-4.5])cube([3,13,7]);
        translate([-2.5,tx?65:44,-4.5])cube([3,13,7]);
        for(x=axes(tx))
            translate([x,-3.55-extension(tx),2.55])rotate([90,0,0])mirror([1,0,0])linear_extrude(.7)
                text(x<18?"2.4":"915",size=2.7,halign="center",valign="center",font="Helvetica Neue:style=Bold");
        port(tx);
    }
}
module doorOutline(extra,z,h){
    translate([18,68,z]) rounded(31+extra,65+extra,3,h);
}
// Integral transverse leaf at USB end. Push the ribbed pad toward the antenna.
// The latch is flat on the bed. Its tooth engages the inner face of the shell.
module door(){
    color(edge)difference(){
        union(){
            difference(){
                doorOutline(0,-19,1.82);
                translate([18,98.6,-19.2])rounded(24.4,8.1,.85,3);
            }
            for(x=[7,29])translate([x-2,32.6,-17.35])cube([4,4.4,1.1]);
            // 1.6 mm wide leaf, with a radiused root and a free end stop.
            translate([5.1,98.5,-19])cube([17.8,1.6,3.6]);
            translate([5.1,96.85,-19])cube([.85,3.25,3.6]);
            difference(){
                translate([5.7,96.9,-19])cube([1.8,1.7,3.6]);
                translate([7.5,96.8,-19.1])cylinder(r=1.7,h=4);
            }
            translate([25.6,98.26,-19])rounded(7.8,3.8,.55,3.6);
            // Retaining shoulder 0.35 mm clear of the inner wall.
            // Ramp on the insertion side only.
            translate([23.5,0,0])rotate([90,0,90])linear_extrude(4.2)
                polygon([[99.2,-16.65],[101.55,-16.65],[101.55,-15.95],
                         [100,-14.35],[99.2,-14.35]]);
        }
        for(y=[97.25,98.25,99.25])translate([25.6,y,-19.1])rounded(6.2,.55,.24,.6);
        translate([25.6,90.7,-19.1])linear_extrude(.55)
            polygon([[-3,1],[0,-2],[3,1],[2,2],[0,0],[-2,2]]);
    }
}
// Standard-polarity 1/4-36 SMA. Confirm the vendor bushing before machining.
module axisRF(tx) {
    for(x=axes(tx))translate([x,-4-extension(tx),tx?-9.5:-7.8])rotate([90,0,0])children();
}
module stub(tx){
    axisRF(tx){
        color("#a88750"){
            cylinder(d=10.5,h=2.2,$fn=6);
            cylinder(d=6.35,h=7);
        }
        color(key){
            translate([0,0,2.6])cylinder(d=8.8,h=6,$fn=6);
            translate([0,0,8.5])cylinder(d=7,h=11.2);
            translate([0,0,19.6])cylinder(d1=7,d2=5.9,h=.7);
        }
    }
}
module rear(tx,withOptics=optics){
    w=pcbw(tx); l=pcbl(tx); z=base(tx);
    color(edge) difference(){
        union(){
            difference(){
                blank(tx,z,-1.6,false);
                translate([w/2,(l-extension(tx))/2,z+2])rounded(w+4,l+4+extension(tx),4.2,-z+1);
                if(tx){
                    doorOutline(.55,-20,3);
                    for(x=[7,29])translate([x-2.4,32,-17.65])cube([4.8,6,2]);
                }
            }
            translate([w/2-9,l+.35,-4.2])cube([18,1.9,2.6]);
            screwPts(tx) translate([0,0,z+1])cylinder(d=5.25,h=-z-2.6);
            if(tx){
                // Fill the slight corner roll under each washer for a flat seat.
                axisRF(true) translate([0,0,-1.5]) cylinder(d=11.4,h=1.5);
                // Laser pocket along Y. Insulate the positive brass housing.
                if(withOptics)translate([18,9,-12.25])difference(){
                    cube([13,21,10],center=true);
                    translate([0,0,3.3])rotate([90,0,0])cylinder(d=9.6,h=23,center=true);
                }
                // Backing for AAA tray, open towards battery door.
                translate([18,67,-3.95])rounded(27.5,53,2,1.2);
                for(x=[3.75,32.25])translate([x-1,43,-17.1])cube([2,48,14.2]);
                // Guard behind the release slot. Leave clearance for the leaf and hook.
                translate([18,98.5,-13.55])rounded(28,9,1.5,1.5);
                for(x=[1.6,30.3])translate([x,94.5,-17.1])cube([3.05,5.4,4.8]);
                for(x=[1.2,32.9])translate([x,36,-17.75])cube([1.9,64,1.05]);
            }
        }
        screwPts(tx){
            translate([0,0,z-1]) cylinder(d=2.35,h=-z+1);
            translate([0,0,z-.1]) cylinder(d=4.4,h=tx?6.5:3.5);
        }
        axisRF(tx)translate([0,0,-6])cylinder(d=6.6,h=8);
        if(tx){
            // Fingertip scallop beside latch. Keep material under the catch.
            translate([25.6,100.4,-19.2])scale([7.2,5.8,1.1])sphere(r=1);
            // Positive terminal wiring relief below J2
            translate([27,54,-6])cube([7,7,5]);
            doorOutline(.55,-19.1,2.13);
            if(withOptics) translate([18,-7,-8.95])rotate([90,0,0])cylinder(d=6,h=14,center=true);
        }
        translate([w-.5,l-30,-4.5])cube([3,13,7]);
        translate([-2.5,tx?65:44,-4.5])cube([3,13,7]);
        port(tx);
    }
}
module assembled(tx){
    mirror([0,1,0]){
        front(tx); rear(tx); stub(tx);
        if(tx)door();
        t=ceiling(tx);
        color("#778696") translate([pcbw(tx)/2,tx?85:68,t+1.64])scale([1,1,.47])logo();
        for(b=buttons(tx))translate([b[0],b[1],0])cap(tx,b,true);
        color(lime)light(tx)translate([0,0,1.5])cylinder(d=2,h=7);
        if(!tx){
            color("#071017")translate([27,20,t-.8])rounded(35,23,1.9,.8);
            for(row=[[15,"CLIKKA    RX",2.6],[21,"STAGE  01",3.6],[26,"917 MHz",2.3]])
                color("#b6ecff")translate([27,row[0],t+.03])mirror([0,1,0])linear_extrude(.05)
                    text(row[1],size=row[2],halign="center",valign="center",font="Menlo:style=Bold");
        }
    }
}
tx=model=="tx";
if(part=="pair"){
    translate([-54,43,19])assembled(true);
    translate([4,32,16])assembled(false);
}
// Optional separate translucent insert. Alternative to cut 2 mm stock.
if(part=="lightpipe" && tx)cylinder(d=2,h=7);
if(part=="front") translate([0,0,ceiling(tx)+(tx?2.95:2)])rotate([180,0,0])mirror([0,1,0])front(tx);
if(part=="rear") translate([0,0,-base(tx)])mirror([0,1,0])rear(tx);
if(part=="door")translate([0,0,19]) mirror([0,1,0])door();
if(part=="next"||part=="back"||part=="laser"||part=="motion"){
    idx=(part=="laser"||part=="motion")?0:part=="next"?(tx?1:0):(tx?2:1);
    translate([0,0,ceiling(tx)+(idx==0&&tx?2.25:part=="next"?3.65:3)])rotate([180,0,0])mirror([0,1,0])cap(tx,buttons(tx)[idx]);
}
// Comparison view of the two rear shell noses. Left is the standard unit.
module nose(isOptical) {
    // Geometry from the production parameters, shown with a connector for scale.
    mirror([0,1,0]){
        rear(true,isOptical);
        stub(true);
    }
}
if(part=="options"){
    translate([12,0,0])nose(false);
    translate([-48,0,0])nose(true);
}
