"""Build the mechanical and layered PCB meshes, millimetres, board +Y toward antenna."""

import math, os, re, json, zipfile, subprocess
from pathlib import Path
import shapely as sh
from collections import Counter
from sexpdata import loads
import trimesh as tm


base = Path(__file__).resolve().parents[1]
os.chdir(base)
out = base / "studio" / "mesh"
out.mkdir(exist_ok=True)


def fields(s, key):
    return [x[1:] for x in s if isinstance(x, list) and str(x[0]) == key]


def field(s, key, default=None):
    return next(iter(fields(s, key)), [default])


def polygons(geom):
    if geom.is_empty or geom.area < 1e-8:
        return
    if geom.geom_type == "Polygon":
        yield geom
    else:
        for g in geom.geoms:
            yield from polygons(g)


def export(name, g, z, h):
    pieces = []
    for poly in polygons(sh.set_precision(g, 0.00001)):
        m = tm.creation.extrude_polygon(poly, h, engine="earcut")
        m.apply_translation([0, 0, z])
        pieces.append(m)
    tm.util.concatenate(pieces).export(out / (name + ".stl"))


def oval(x, y, w, h):
    dx = max(0, (w - h) / 2)
    dy = max(0, (h - w) / 2)
    return sh.LineString([(x - dx, y - dy), (x + dx, y + dy)]).buffer(min(w, h) / 2, quad_segs=12)


def check_copper(gerber, pads, traces):
    # KiCad emits D03 flashes for each pad and via in this project.
    apertures = {}
    expected = Counter()
    segments = Counter()
    for line in gerber.splitlines():
        if m := re.match(r"%ADD(\d+)[COR],([.0-9]+)(?:X([.0-9]+))?", line):
            apertures[m[1]] = float(m[2]), float(m[3] or m[2])
        elif m := re.match(r"D(\d+)\*", line):
            sx, sy = apertures[m[1]]
        elif m := re.match(r"X(-?\d+)Y(-?\d+)D03", line):
            expected[(int(m[1]), int(m[2]), round(sx * 1e6), round(sy * 1e6))] += 1
        elif m := re.match(r"X(-?\d+)Y(-?\d+)D0([12])", line):
            xy = (int(m[1]), int(m[2]))
            if m[3] == "1":
                segments[(*sorted((prev, xy)), round(sx * 1e6))] += 1
            prev = xy
    assert traces == segments, (traces - segments, segments - traces)
    print(sum(traces.values()), "track segments match Gerber endpoints and widths")
    actual = Counter()
    for pad in pads:
        a, b, c, d = pad.bounds
        actual[tuple(round(v * 1e6) for v in [(a + c) / 2, (b + d) / 2, c - a, d - b])] += 1
    assert actual == expected, (list((actual - expected).items())[:5], list((expected - actual).items())[:5])
    print(sum(actual.values()), "flashes match Gerber positions and sizes")


def circuit(role, w, l):
    pcb = loads((base / role / (role + ".kicad_pcb")).read_text())
    holes = []
    lands = []
    pth = []
    via = []
    traces = {"F.Cu": Counter(), "B.Cu": Counter()}
    parts = {}
    tracks = {"F.Cu": [], "B.Cu": []}
    for f in fields(pcb, "footprint"):
        x, y, *angle = field(f, "at")
        a = angle[0] if angle else 0
        t = math.radians(a)
        ref = field(f, "property")[1]
        parts[ref] = dict(name=f[0].split(":")[-1], x=x, y=-y, a=a, pads=[])
        for pad in fields(f, "pad"):
            u, v = field(pad, "at")[:2]
            px = x + u * math.cos(t) + v * math.sin(t)
            py = -y + u * math.sin(t) - v * math.cos(t)
            sx, sy = field(pad, "size")
            if a % 180:
                sx, sy = sy, sx
            drill = field(pad, "drill")
            if drill[0]:
                holes.append(oval(px, py, drill[-2] if len(drill) > 1 else drill[0], drill[-1]))
            if not pad[0]:
                continue
            g = (
                oval(px, py, sx, sy)
                if drill[0]
                else sh.box(px - sx / 2, py - sy / 2, px + sx / 2, py + sy / 2)
            )
            lands.append(g)
            if drill[0]:
                pth.append(g)
            parts[ref]["pads"].append([pad[0], u, -v, *field(pad, "size")])
    for v in fields(pcb, "via"):
        x, y = field(v, "at")
        via.append(sh.Point(x, -y).buffer(field(v, "size")[0] / 2, quad_segs=10))
        holes.append(sh.Point(x, -y).buffer(field(v, "drill")[0] / 2, quad_segs=10))
    for tr in fields(pcb, "segment"):
        path = [(x, -y) for x, y in [field(tr, "start"), field(tr, "end")]]
        endpoints = sorted(tuple(round(val * 1e6) for val in pt) for pt in path)
        traces[field(tr, "layer")[0]][(*endpoints, round(field(tr, "width")[0] * 1e6))] += 1
        tracks[field(tr, "layer")[0]].append(sh.LineString(path).buffer(field(tr, "width")[0] / 2))
    bounds = sh.box(0, -l, w, 0)
    assert all(bounds.contains(g) for g in holes + lands)
    cut = sh.union_all(holes)
    core = bounds.difference(cut)
    export(role + "-substrate", core, -1.55, 1.5)
    for n, layer in enumerate(["F.Cu", "B.Cu"]):
        pads = sh.union_all(pth if n else lands).intersection(core)
        signals = sh.union_all(tracks[layer] + via).difference(cut).difference(pads)
        z = -1.586 if n else -0.051
        export(role + str(n) + "-pads", pads, z - 0.012 * n, 0.051)
        export(role + str(n) + "-traces", signals, z, 0.037)
        export(role + str(n) + "-all", pads.union(signals), 0, 0.045)
    for i, zn in enumerate(fields(pcb, "zone")):
        g = sh.union_all(
            [
                sh.Polygon([(x, -y) for x, y in fields(field(p, "pts"), "xy")]).buffer(0)
                for p in fields(zn, "filled_polygon")
            ]
            + via
            + pth
        )
        assert field(zn, "layer")[0] == ["In1.Cu", "In2.Cu"][i]
        assert g.intersection(core).area > 0.85 * w * l
        export(role + str(i) + "-inner", g.intersection(core), 0, 0.045)
    # Silkscreen strokes are the actual fabrication Gerber.
    with zipfile.ZipFile(next(Path(role).glob("*REVIEW.zip"))) as z:
        for ext, pads in [("gtl", lands), ("gbl", pth)]:
            check_copper(
                z.read(next(f for f in z.namelist() if f.endswith("." + ext))).decode(),
                pads + via,
                traces["F.Cu" if ext == "gtl" else "B.Cu"],
            )
        silk = z.read(next(f for f in z.namelist() if f.endswith(".gto"))).decode()
    width = float(re.search(r"ADD10C,([0-9.]+)", silk)[1])
    lines = []
    for x, y, d in re.findall(r"X(-?\d+)Y(-?\d+)D0(\d)\*", silk):
        point = (int(x) / 1e6, int(y) / 1e6)
        if d == "1":
            lines.append(sh.LineString([prev, point]).buffer(width / 2, quad_segs=4))
        prev = point
    export(role + "-silk", sh.union_all(lines), -0.012, 0.025)
    (out / (role + ".json")).write_text(json.dumps(parts))
    print(role, len(lands), "pads", len(holes), "drills", {k: len(v) for k, v in tracks.items()})
    # Use the same cap engravings and logo as the print files.
    scad = (base / "case/clikka.scad").read_text()
    for key in ["logo", "motion", "laser", "next", "back"]:
        if role == "rx" and key in ("motion", "laser", "logo"):
            continue
        tx = "true" if role == "tx" else "false"
        if key == "logo":
            geo = "scale([1,1,.43])logo();"
        else:
            index = {"next": int(role == "tx"), "back": 1 + int(role == "tx"), "motion": 0, "laser": 0}[key]
            geo = f"b=buttons({tx})[{index}];linear_extrude(.37)marking(b[3],b[2]);"
        path = out / "inlay.scad"
        path.write_text(scad + "\nmirror([0,1,0]){" + geo + "}")
        subprocess.run(
            [
                "openscad",
                "--backend=Manifold",
                "--export-format",
                "binstl",
                "-D",
                'part="inlay"',
                "-D",
                "optics=" + ("true" if key == "laser" else "false"),
                "-o",
                str(out / (role + "-" + key + ".stl")),
                str(path),
            ],
            check=True,
            capture_output=True,
        )
        path.unlink()
    for key in ["front", "rear", "next", "back"] + (
        ["door", "motion", "laser", "aperture"] if role == "tx" else []
    ):
        f = base / "case/print" / (role + "-" + key + ".stl")
        if key == "laser":
            f = base / "case/optics-review/tx-laser.stl"
        if key == "aperture":
            f = base / "case/optics-review/tx-rear-aperture.stl"
        m = tm.load(f)
        if key in ("front", "next", "back", "motion", "laser"):
            m.apply_transform(tm.transformations.rotation_matrix(math.pi, [1, 0, 0]))
            m.apply_translation(
                [
                    0,
                    0,
                    (6.5 if role == "tx" else 10.5)
                    + {
                        "front": 2.95 if role == "tx" else 2,
                        "back": 3,
                        "next": 3.65,
                        "motion": 2.25,
                        "laser": 2.25,
                    }[key],
                ]
            )
        else:
            m.apply_translation([0, 0, -19 if role == "tx" else -16])
        m.export(out / (role + "-case-" + key + ".stl"))


circuit("tx", 36, 106)
circuit("rx", 54, 84)
