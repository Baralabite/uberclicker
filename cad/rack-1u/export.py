#!/usr/bin/env python3
"""Regenerate the six-slot shelf independently of the desktop dock."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent))
from build import OPENSCAD, check_mesh


def render(part, output, *args, empty=False):
    command = [OPENSCAD, "--hardwarnings", "-D", f'part="{part}"', *args,
               "-o", str(output), str(ROOT / "rack.scad")]
    result = subprocess.run(command, capture_output=True, text=True)
    log = result.stdout + result.stderr
    if "ERROR:" in log or "WARNING:" in log:
        raise RuntimeError(log)
    if empty:
        if "Current top level object is empty" not in log or output.exists():
            raise RuntimeError(f"Interference in {part}\n{log}")
    elif result.returncode or not output.is_file() or not output.stat().st_size:
        raise RuntimeError(f"Export failed for {part}\n{log}")
    return output


def main():
    report = dict(status="Rack geometry checks. See cad/rack-1u/README.md for print verification and load limits.",
                  tool=subprocess.check_output([OPENSCAD, "--version"], stderr=subprocess.STDOUT,
                                               text=True).strip(), meshes=[], checks=[])
    for folder in ["exports", "previews"]:
        (ROOT / folder).mkdir(exist_ok=True)
    sets = {"kobra-plate": 14, "keys": 4, "mounts": 8, "wedges": 2}
    for part in ["frame-left", "frame", "frame-right", "tray-m5", "m5-key", "tray-tbeam",
                 "case-clip", "half-left", "half-right", "keys", "mounts", "wedges", "ear-test", "kobra-plate"]:
        path = render(part, ROOT / "exports" / (part + ".stl"), "--export-format", "binstl")
        mesh = check_mesh(path, solids=sets.get(part, 1), root=ROOT)
        report["meshes"].append(mesh)
        if part == "kobra-plate":
            low, high = mesh["bounds_mm"]
            assert all(-210 <= low[i] < high[i] <= 210 for i in (0, 1)) and high[2] <= 500
            report["checks"].append(dict(part=part, printer="Anycubic Kobra 3 Max",
                                         volume_mm=[420, 420, 500], fits_centered=True,
                                         edge_margin_mm=[round(210-max(-low[i],high[i]), 2) for i in (0, 1)]))
        print("Checked", part)
    with tempfile.TemporaryDirectory() as tmp:
        render("check-joints", Path(tmp) / "check-joints.stl", empty=True)
        report["checks"].append(dict(part="check-joints", empty_intersection=True,
                                     seam_keys=4, rail_pins=6, wedges=2))
        for part, count in [("check-shoulders", 8), ("check-wedge", 3)]:
            path = render(part, Path(tmp) / (part+".stl"), "--export-format", "binstl")
            check_mesh(path, solids=count, root=Path(tmp))
            report["checks"].append(dict(part=part, contact_regions=count))
        render("check-usb", Path(tmp) / "usb.stl", empty=True)
        report["checks"].append(dict(part="check-usb", straight_corridor_mm=[16,10],
                                     empty_intersection=True))
        for part in ["check-m5", "check-tbeam"]:
            render(part, Path(tmp) / (part + ".stl"), empty=True)
            report["checks"].append(dict(part=part, empty_intersection=True,
                                         withdrawal_mm=[0, 6, 45, 100]))
        back = render("check-back", Path(tmp) / "back.stl", "--export-format", "binstl")
        patch = check_mesh(back, root=Path(tmp))
        assert patch["size_mm"] == [40, 46, 0.1] and patch["volume_mm3"] == 184, \
            "Expected the M5 back to lie flat across the support"
        report["checks"].append(dict(part="check-back", contact_mm=[40, 46], offset_mm=0.1))
        render("check-pull", Path(tmp) / "check-pull.stl", empty=True)
        report["checks"].append(dict(part="check-pull", empty_intersection=True,
                                     fixed="frame, M5 tray and USB assembly",
                                     withdrawal_mm=[0, 1, 2, 3, 4, 5, 6, 10, 17, 30, 45, 60, 100]))
        stops = render("check-catches", Path(tmp) / "stops.stl", "--export-format", "binstl")
        contact = check_mesh(stops, solids=2, root=Path(tmp))
        assert contact["size_mm"][0] > 64, "Expected catches at opposite sides of the tray"
        report["checks"].append(dict(part="check-catches", stops_engaged=2, forced_travel_mm=1.5))
    for name, part, size, camera, extra in [
        ("rack", "assembly", "2000,900", "157,-505,384,0,47,20", []),
        ("kobra-plate", "kobra-plate", "1400,1060", "0,-310,860,0,0,20", []),
        ("joint", "joint-detail", "1200,1100", "222,-237,387,0,58,34", []),
        ("mount", "rail-detail", "950,1100", "107,111,89,0,8,27", []),
        ("rear", "assembly", "2000,880", "-98,592,273,0,48,20", []),
        ("trays", "trays", "1200,1100", "139,-270,375,36,49,16", []),
        ("slide", "detail", "1000,1050", "208,-277,390,0,16,15", []),
        ("m5-pull", "m5-detail", "1200,1350", "156,-250,466,0,16,16", []),
        ("tray-fit", "trays", "1200,1100", "124,-223,344,36,36,10",
         ["-D", "show_devices=false", "-D", "show_cables=false"]),
    ]:
        render(part, ROOT / "previews" / (name + ".png"), "--render", "--projection", "o",
               "--colorscheme", "Tomorrow", "--imgsize", size, "--camera", camera, *extra)
    (ROOT / "exports" / "validation.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
