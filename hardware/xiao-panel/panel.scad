// XIAO panel mock-up, mm. Front prints face down. Tape lid for easy changes.
part = "panel16";
W=44; L=126; T=2; depth=33; $fn=80;
module outline(inset,height) {
  translate([W/2,L/2,0]) linear_extrude(height)
    offset(r=7-inset) square([W-14,L-14],center=true);
}
module panel(center) {
  difference(){
    outline(0,T);
    for(y=[24,53,82]) translate([W/2,y,-1]) cylinder(d=(y==53?center:16)+.35,h=T+2);
  }
  for (x=[2.5,W-4.1],y=[10,68,99])
    translate([x,y,T-.1])cube([1.6,16,3.1]);
}
module tray(sma){
  difference(){
    outline(0,depth);
    translate([0,0,2])outline(2,depth);
    // Split cable slot lets USB lead and port position float during fit.
    translate([11,L-3,3]) cube([22,5,depth]);
    for(x=[12.5,31.5]){
      if(sma) translate([x,4,10]) rotate([90,0,0]) cylinder(d=6.6,h=6);
      else translate([x-2,-1,depth-5]) cube([4,5,7]);
    }
  }
}
if(part=="tray") tray(false);
if(part=="sma") tray(true);
if(part=="panel16") panel(16);
if(part=="panel24") panel(24);
if(part=="coupon")difference(){
  cube([58,32,T]);
  for(pt=[[14,16],[41,24]])translate([pt.x,16,-1])cylinder(d=pt.y+.35,h=4);
}
