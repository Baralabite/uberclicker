#!/usr/bin/env python3
"""Export fit prototypes and check closed, oriented STL topology; no pip packages."""
import collections
import json
import math
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
SCAD = ROOT / "charging-dock.scad"
OPENSCAD = os.environ.get("OPENSCAD") or shutil.which("openscad")
if not OPENSCAD:
    raise SystemExit("OpenSCAD is required (or set OPENSCAD to its executable).")


def run(name, part, bays=2, suffix="stl", extra=()):
    folder = ROOT / ("previews" if suffix == "png" else "exports")
    folder.mkdir(exist_ok=True)
    path = folder / f"{name}.{suffix}"
    command = [OPENSCAD, "--hardwarnings", "-D", f'part="{part}"', "-D", f"bays={bays}"]
    if suffix == "stl":
        command += ["--export-format", "binstl"]
    result = subprocess.run(command + list(extra) + ["-o", str(path), str(SCAD)],
                            capture_output=True, text=True)
    if result.returncode or not path.exists() or path.stat().st_size == 0:
        raise RuntimeError(f"Export failed: {name}\n{result.stdout}\n{result.stderr}")
    if "WARNING:" in result.stderr or "ERROR:" in result.stderr:
        raise RuntimeError(result.stderr)
    return path


def check_mesh(path, solids=1, root=ROOT):
    data = path.read_bytes()
    count, = struct.unpack_from("<I", data, 80)
    assert count > 0 and len(data) == 84 + count*50, f"Invalid binary STL: {path}"
    edges = collections.defaultdict(list)
    points = set()
    volume = 0
    for i in range(count):
        values = struct.unpack_from("<12fH", data, 84+i*50)
        a, b, c = [tuple(values[j:j+3]) for j in (3, 6, 9)]
        assert all(math.isfinite(v) for p in (a,b,c) for v in p)
        assert len({a,b,c}) == 3, f"Collapsed triangle: {path}"
        cross = ((b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]),
                 (b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]),
                 (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))
        assert sum(v*v for v in cross) > 0, f"Zero-area triangle: {path}"
        volume += (a[0]*(b[1]*c[2]-b[2]*c[1]) +
                   a[1]*(b[2]*c[0]-b[0]*c[2]) + a[2]*(b[0]*c[1]-b[1]*c[0]))/6
        points.update((a,b,c))
        for u,v in ((a,b),(b,c),(c,a)):
            edges[tuple(sorted((u,v)))].append((i, u < v))
    assert all(len(v) == 2 and v[0][1] != v[1][1] for v in edges.values()), \
        f"Open/nonmanifold/inconsistently wound edges: {path}"
    neighbours = [[] for _ in range(count)]
    for (a,_),(b,_) in edges.values():
        neighbours[a].append(b)
        neighbours[b].append(a)
    seen = set()
    components = 0
    for start in range(count):
        if start in seen:
            continue
        components += 1
        stack = [start]
        seen.add(start)
        while stack:
            for i in neighbours[stack.pop()]:
                if i not in seen:
                    seen.add(i)
                    stack.append(i)
    assert components == solids, f"Expected {solids} solids, found {components}: {path}"
    assert volume > 0, f"Nonpositive volume: {path}"
    low = [min(p[i] for p in points) for i in range(3)]
    high = [max(p[i] for p in points) for i in range(3)]
    assert abs(low[2]) < 0.001, f"Part does not sit on print bed: {path}"
    return dict(file=str(path.relative_to(root)), triangles=count, connected_solids=components,
                closed_edges=True, consistent_winding=True,
                bounds_mm=[[round(x,3) for x in p] for p in (low,high)],
                size_mm=[round(b-a,3) for a,b in zip(low,high)], volume_mm3=round(volume,2))


if __name__ == "__main__":
    version = subprocess.check_output([OPENSCAD,"--version"], stderr=subprocess.STDOUT, text=True).strip()
    report = {"status":"M5 dock geometry checks. See docs/charging-dock.md for print verification and cable fit.",
              "tool":version, "meshes":[], "parameter_checks":[]}
    for name,part,bays in [("dock-1-bay","dock",1),("dock-2-bay","dock",2),
                           ("fit-coupon","coupon",1),("retaining-key","key",1),("usb-test","usb-test",1)]:
        report["meshes"].append(check_mesh(run(name,part,bays)))
        print(f"Checked {name}",flush=True)
    report["meshes"].append(check_mesh(run("cable-kit","kit",1), solids=6))
    for name,defs,valid in [
        ("offset-port", ["port_x=2", "port_from_back=8.5"], True),
        ("rear-flush", ["rear_inset=0"], True),
        ("rear-inset-too-large", ["rear_inset=5"], False),
        ("reversed-stations", ["middle_h=22"], False),
        ("inverted-taper", ["middle_d=16"], False),
        ("flare-leaves-insufficient-wall", ["lead_in=2.5"], False),
        ("pocket-ends-below-middle-station", ["pocket_depth=8"], True),
        ("flare-crosses-middle-station", ["pocket_depth=11"], True),
        ("smaller-plug-body", ["plug_w=10", "plug_d=5"], True),
        ("larger-plug-body", ["plug_w=16", "plug_d=9"], True),
        ("large-cable-with-clearance", ["cable_d=5", "boot_d=6.5"], True),
        ("roof-too-low-for-side-loading", ["cable_slot_h=10"], False),
        ("straight-sided-base", ["base_scale=1", "port_from_back=10.7"], True),
        ("narrower-bottom-rejected", ["base_scale=0.9"], False),
        ("tabs-block-side-loading", ["cable_slot_w=6"], False),
        ("bend-too-large-for-floor", ["cable_bend_r=17"], False),
        ("boot-too-wide-for-key", ["boot_d=7"], False),
        ("boot-enters-bend", ["boot_h=15"], False),
        ("key-track-enters-arch", ["key_t=7"], False),
        ("plug-too-wide", ["plug_w=17"], False),
        ("plug-too-deep", ["plug_d=11"], False),
        ("tip-opening-exceeds-plug-body", ["tip_clearance=2"], False),
        ("no-plug-ledge", ["plug_protrusion=6.5"], False),
        ("invalid-bay-count", ["bays=3"], False),
        ("pocket-exceeds-insertion-limit", ["pocket_depth=30"], False),
        ("no-depth-clearance", ["depth_trim=0.7"], False),
        ("arrow-exceeds-spring-window", ["spring_arrow=2"], False),
        ("steep-arrow", ["spring_ramp=1"], False),
        ("oversized-corner-radius", ["corner_r=20"], False),
        ("plug-body-too-tall", ["plug_body_h=23"], False)]:
        command = [OPENSCAD,"--hardwarnings","-D",'part="dock"']
        for definition in defs:
            command += ["-D",definition]
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)/"check.echo"
            result = subprocess.run(command+["-o",str(output),str(SCAD)],capture_output=True,text=True)
            diagnostic = result.stdout+result.stderr+(output.read_text() if output.exists() else "")
            errors = result.returncode != 0 or "ERROR:" in diagnostic
            assert errors != valid, f"Parameter check failed: {name}\n{diagnostic}"
        report["parameter_checks"].append({"case":name,"expected_valid":valid,"passed":True})
    for part in ("body-clearance","spring-clearance","key-clearance","cable-clearance"):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)/"intersection.stl"
            result = subprocess.run([OPENSCAD,"--hardwarnings","-D",f'part="{part}"',
                                     "-o",str(output),str(SCAD)],capture_output=True,text=True)
            assert "Current top level object is empty" in result.stderr and not output.exists(), \
                f"Unexpected overlap in {part}\n{result.stderr}"
        report[part.replace("-","_")+"_check"] = {"empty_intersection":True}
    for bays in [1,2]:
        run(f"dock-concept-{bays}-bay","assembly",bays,"png",
            ["--render","--imgsize","1400,1100","--projection","o","--colorscheme","Tomorrow",
             "--camera","95,-125,195,0,0,28","--viewall"])
    run("cable-tabs-underside","assembly",2,"png",
        ["--render","--imgsize","1500,1100","--projection","o","--colorscheme","Tomorrow",
         "--camera","100,120,-145,0,0,20","--viewall"])
    run("usb-section","section",1,"png",
        ["--render","--imgsize","1100,1000","--projection","o","--colorscheme","Tomorrow",
         "--camera","188,103,93,0,0,30"])
    run("cable-exit-rear","dock",1,"png",
        ["--render","--imgsize","1000,700","--projection","o","--colorscheme","Tomorrow",
         "--camera","0,100,12,0,0,12"])
    (ROOT/"exports"/"validation.json").write_text(json.dumps(report,indent=2)+"\n")
    print("Screwless dock exports, mesh checks and previews complete.")
