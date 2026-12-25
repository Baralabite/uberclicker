"""Compare the exported copper connectivity with the schematic netlist.

Specific to the metric straight-line dark Gerbers and Excellon drills in this package.
Uses component-pad IDs but never the Gerber net tags to infer connectivity.
"""

import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

import shapely as sh


def drills(src):
    sizes = {}
    assert "METRIC" in src
    for line in src.splitlines():
        if m := re.fullmatch(r"T(\d+)C([\d.]+)", line):
            sizes[m[1]] = float(m[2])
        elif m := re.fullmatch(r"T(\d+)", line):
            r = sizes[m[1]] / 2
        elif line.startswith("X"):
            xy = [(float(x), float(y)) for x, y in re.findall(r"X([\d.-]+)Y([\d.-]+)", line)]
            assert len(xy) == 1 or (len(xy) == 2 and "G85" in line)
            yield (sh.Point(*xy[0]) if len(xy) == 1 else sh.LineString(xy)).buffer(r, quad_segs=20)


def gerber(src):
    assert "%FSLAX46Y46*%" in src and "%MOMM*%" in src and "%LPC" not in src
    prev = None
    apertures = {}
    region = None
    pin = None
    shapes = []
    flash = []
    for line in src.splitlines():
        if line.startswith("%TD"):
            pin = None
        elif m := re.match(r"%TO.P,([^,]+),([^,*]+)", line):
            pin = (m[1], m[2])
        elif m := re.match(r"%ADD(\d+)([COR]),([.\d]+)(?:X([.\d]+))?", line):
            apertures[m[1]] = m[2], float(m[3]), float(m[4] or m[3])
        elif m := re.match(r"D(\d+)\*", line):
            shape, w, h = apertures[m[1]]
        elif line == "G36*":
            region = []
        elif line == "G37*":
            shapes.append(sh.Polygon(region).buffer(0))
            region = None
        elif m := re.fullmatch(r"X(-?\d+)Y(-?\d+)D0([123])\*", line):
            x, y = int(m[1]) / 1e6, int(m[2]) / 1e6
            if region is not None:
                assert m[3] == "1" or (not region and m[3] == "2")
                region.append((x, y))
            elif m[3] == "3":
                if shape == "R":
                    g = sh.box(x - w / 2, y - h / 2, x + w / 2, y + h / 2)
                else:
                    dx, dy = max(0, (w - h) / 2), max(0, (h - w) / 2)
                    g = sh.LineString([(x - dx, y - dy), (x + dx, y + dy)]).buffer(
                        min(w, h) / 2, quad_segs=24
                    )
                shapes.append(g)
                flash.append((pin, g))
            elif m[3] == "1":
                assert shape == "C" and prev is not None
                shapes.append(sh.LineString([prev, (x, y)]).buffer(w / 2, quad_segs=20))
            prev = (x, y)
        elif not line.startswith(("%", "G04", "G01", "M02")):
            raise ValueError(line)
    assert region is None
    return sh.union_all(shapes), flash


def check(role):
    folder = Path(role)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "netlist.xml"
        subprocess.run(
            [
                "kicad-cli",
                "sch",
                "export",
                "netlist",
                "--format",
                "kicadxml",
                "-o",
                path,
                folder / (role + ".kicad_sch"),
            ],
            check=True,
            capture_output=True,
        )
        nets = ET.parse(path).findall(".//nets/net")
        expected = {
            (n.get("ref"), n.get("pin")): net.get("name") for net in nets for n in net.findall("node")
        }
    with ZipFile(folder / (role + "-gerbers-REVIEW.zip")) as z:
        assert not z.testzip()
        plated = list(drills(z.read(role + "-PTH.drl").decode()))
        bare = list(drills(z.read(role + "-NPTH.drl").decode()))
        cuts = sh.union_all(plated + bare)
        layers = [
            gerber(z.read(next(n for n in z.namelist() if n.endswith("." + ext))).decode())
            for ext in ["gtl", "g1", "g2", "gbl"]
        ]
    # Each connected 2D copper polygon starts as an independent conductor.
    islands = []
    trees = []
    offsets = []
    for layer, _ in layers:
        pieces = sh.get_parts(layer.difference(cuts))
        assert all(g.area > 1e-7 for g in pieces)
        offsets.append(len(islands))
        trees.append(sh.STRtree(pieces))
        islands.extend(pieces)
    links = list(range(len(islands)))

    def root(i):
        while links[i] != i:
            links[i] = links[links[i]]
            i = links[i]
        return i

    def hits(k, g):
        return [int(i + offsets[k]) for i in trees[k].query(g, predicate="intersects")]

    # All plated slots and holes must have a complete annulus on each copper layer.
    for bore in plated:
        annulus = bore.buffer(0.09).difference(bore)
        barrel = []
        for k in range(4):
            ring = hits(k, annulus)
            assert len(ring) == 1 and annulus.difference(islands[ring[0]]).area < 1e-6, (role, k, bore.bounds)
            barrel.extend(ring)
        for i in barrel[1:]:
            links[root(i)] = root(barrel[0])
    assignments = defaultdict(set)
    reverse = defaultdict(set)
    seen = set()
    for pin, land in layers[0][1]:
        if pin is None:
            continue
        tag = expected[pin]
        seen.add(pin)
        conductors = {root(i) for i in hits(0, land.difference(cuts))}
        assert len(conductors) == 1
        index = conductors.pop()
        assignments[tag].add(index)
        reverse[index].add(tag)
    assert seen == set(expected), set(expected) - seen
    assert all(len(x) == 1 for x in assignments.values()), ("open", assignments)
    assert all(len(x) == 1 for x in reverse.values()), ("short", reverse)
    assert {root(i) for i in range(len(links))} == set(reverse), "unassigned copper island"
    print(
        role,
        len(seen),
        "symbol pins,",
        len(assignments),
        "nets including isolated pads,",
        len(plated),
        "plated drills/slots,",
        len(bare),
        "unplated drills. No opens, shorts or orphan copper.",
    )


if __name__ == "__main__":
    for name in ("tx", "rx"):
        check(name)
