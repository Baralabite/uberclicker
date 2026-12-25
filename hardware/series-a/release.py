"""Rebuild and check KiCad design and export review data. Run in series-a."""

import csv
import itertools
import math
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from sexpdata import loads

from layout import make_board
from schematic import sheet


def run(*args):
    r = subprocess.run(
        ["kicad-cli", *args], text=True, capture_output=True, check=False
    )
    if r.returncode:
        raise RuntimeError(r.stdout + r.stderr)


def items(s, key):
    return [k for k in s if isinstance(k, list) and str(k[0]) == key]


def first(s, key, default=None):
    return next(iter(items(s, key)), [None, default])[1:]


def manufacturer(mpn):
    for prefix, vendor in [
        ("100020327", "Seeed Studio"),
        ("0467", "Littelfuse"),
        ("B3U", "Omron"),
        ("DMP", "Diodes Incorporated"),
        ("AP2112", "Diodes Incorporated"),
        ("DRV", "Texas Instruments"),
        ("SN74", "Texas Instruments"),
        ("TPS", "Texas Instruments"),
        ("ESD9", "onsemi"),
        ("MMBT", "onsemi"),
        ("GRM", "Murata"),
        ("LSM6", "STMicroelectronics"),
        ("LTST", "Lite-On"),
        ("RC0603", "Yageo"),
        ("SPM", "TDK"),
        ("USB4105", "Global Connector Technology"),
    ]:
        if mpn.startswith(prefix):
            return vendor
    raise ValueError(mpn)


def oled_only(root):
    """Apply the A2 receiver population option to the common A1 bare board."""
    excluded = {"R11", "D3"}
    for name in ("placement.csv", "assembly-bom.csv", "bom.csv"):
        path = root / name
        with path.open() as stream:
            rows = list(csv.DictReader(stream))
        assert {r["Designator"] for r in rows} >= excluded
        with path.open("w") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
            writer.writeheader()
            for row in rows:
                if row["Designator"] in excluded:
                    if name != "bom.csv":
                        continue
                    row["Assembly"] = "DNP - OLED only"
                writer.writerow(row)
    path = root / "assembly.svg"
    drawing = path.read_text()
    for ref in sorted(excluded):
        assert drawing.count(f">{ref}</text>") == 1
        drawing = drawing.replace(f"<title>{ref} •", f"<title>DNP {ref} •")
        drawing = drawing.replace(
            f">{ref}</text>", f' fill-opacity="1" style="fill:#ff8080">DNP</text>'
        )
    path.write_text(drawing)


def verify(role, parts):
    root = Path(role)
    board = root / (role + ".kicad_pcb")
    sch = root / (role + ".kicad_sch")
    run("sch", "erc", "--exit-code-violations", "-o", root / "erc.txt", sch)
    run(
        "pcb",
        "drc",
        "--schematic-parity",
        "--exit-code-violations",
        "-o",
        root / "drc.txt",
        board,
    )
    run("sch", "export", "pdf", "-o", root / "schematic.pdf", sch)
    run(
        "pcb",
        "export",
        "svg",
        "--mode-single",
        "--page-size-mode",
        "2",
        "--exclude-drawing-sheet",
        "--layers",
        "F.Cu,F.Silkscreen,Edge.Cuts",
        "-o",
        root / "copper.svg",
        board,
    )
    with tempfile.TemporaryDirectory() as d:
        run(
            "pcb",
            "export",
            "gerbers",
            "--check-zones",
            "--layers",
            "F.Cu,In1.Cu,In2.Cu,B.Cu,F.Mask,B.Mask,F.Silkscreen,F.Paste,Edge.Cuts",
            "-o",
            d + "/",
            board,
        )
        run("pcb", "export", "drill", "--excellon-separate-th", "-o", d + "/", board)
        assert (
            len(list(Path(d).glob("*.drl"))) == 2 and len(list(Path(d).glob("*"))) >= 11
        )
        with ZipFile(root / (role + "-gerbers-REVIEW.zip"), "w", ZIP_DEFLATED) as z:
            for f in sorted(Path(d).iterdir()):
                z.write(f, f.name)
    data = loads(board.read_text())
    w, h = (36, 106) if role == "tx" else (54, 84)
    draw = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 {w + 2} {h + 2}" width="{w * 19}" height="{h * 19}"><rect width="{w}" height="{h}" fill="#1b3943"/>'
    ]
    for track in items(data, "segment"):
        if first(track, "layer")[0] != "F.Cu":
            continue
        x, y = first(track, "start")
        a, b = first(track, "end")
        draw.append(
            f'<path d="M{x} {y} L{a} {b}" stroke="#315461" stroke-width="{first(track, "width")[0]}"/>'
        )
    vias = [first(v, "at") for v in items(data, "via")]
    for x, y in vias:
        draw.append(f'<circle cx="{x}" cy="{y}" r=".2" fill="#72989c"/>')
    actual = {}
    targets = {r for r, p in parts.items() if not p[6]}
    pos = {r["Designator"]: r for r in csv.DictReader((root / "placement.csv").open())}
    assert targets == set(pos)
    for f in items(data, "footprint"):
        r = first(f, "property")[1]
        x, y, *rotation = first(f, "at")
        angle = rotation[0] if rotation else 0
        if r in targets:
            row = pos[r]
            assert (
                float(row["Mid X"][:-2]) == x
                and float(row["Mid Y"][:-2]) == -y
                and float(row["Rotation"]) == angle % 360
            )
        if r.startswith("H"):
            d = first(first(f, "pad"), "size")[0]
            draw.append(f'<circle cx="{x}" cy="{y}" r="{d / 2}" fill="white"/>')
            continue
        actual[r] = {}
        draw.append(
            f'<g transform="translate({x} {y}) rotate({-angle})"><title>{r} • {parts[r][1]}</title>'
        )
        rect = items(f, "fp_rect")[0]
        x0, y0 = first(rect, "start")
        x1, y1 = first(rect, "end")
        draw.append(
            f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" fill="#0b222b" stroke="#a8c2ba" stroke-width=".05"/>'
        )
        for pad in items(f, "pad"):
            if not pad[1]:
                continue
            pin = pad[1]
            a, b = first(pad, "at")[:2]
            dx, dy = first(pad, "size")
            n = first(pad, "net")[0]
            actual[r][pin] = n
            color = "#ff8949" if pin in ("1", "A1") else "#ad955e"
            draw.append(
                f'<rect x="{a - dx / 2}" y="{b - dy / 2}" width="{dx}" height="{dy}" fill="{color}"><title>{pin} • {n}</title></rect>'
            )
            if str(pad[2]) == "smd":
                t = math.radians(angle)
                for vx, vy in vias:
                    u = (vx - x) * math.cos(t) - (vy - y) * math.sin(t)
                    v = (vx - x) * math.sin(t) + (vy - y) * math.cos(t)
                    assert (
                        math.hypot(
                            max(0, abs(u - a) - dx / 2), max(0, abs(v - b) - dy / 2)
                        )
                        > 0.125
                    ), (
                        r,
                        pin,
                        vx,
                        vy,
                    )
        scale = min(1, (x1 - x0) / len(r) * 0.98, (y1 - y0) * 0.69)
        turn = 180 if angle in (180, -180) else 0
        draw.append(
            f'<text transform="rotate({turn})" x="{(x1 + x0) / 2}" y="{(y1 + y0) / 2 + scale * 0.36}" text-anchor="middle" font-size="{scale}" font-family="monospace" font-weight="bold" fill="white" stroke="#0b222b" paint-order="stroke" stroke-width=".12">{r}</text></g>'
        )
    (root / "assembly.svg").write_text("\n".join(draw + ["</svg>"]))

    def pins(ref, *expected):
        for i, n in enumerate(expected):
            if n:
                assert actual[ref][str(i + 1)] == n, (ref, i + 1, n)

    u = actual["U1"]
    assert u["33"] == "DM" and u["34"] == "DP" and u["21"] == "3V3" and u["39"] == "GND"
    for pin in ["A6", "B6", "A7", "B7"]:
        assert actual["J1"][pin] == ("D+" if pin.endswith("6") else "D-")
    assert all(
        actual["J1"][k] == v
        for k, v in {
            "A5": "CC1",
            "B5": "CC2",
            "A4": "VBUS",
            "A9": "VBUS",
            "A1": "GND",
            "A12": "GND",
            "SH": "GND",
        }.items()
    )
    pins("R3", "DM", "D-")
    pins("R4", "DP", "D+")
    pins("R5", "CC1", "GND")
    pins("R6", "CC2", "GND")
    assert parts["R5"][0] == parts["R6"][0] == "5k1"
    assert parts["J1"][4] + 3.675 == (107 if role == "tx" else 85)
    assert [u[str(i)] for i in range(2, 7)] == ["SDA", "SCL", "NEXT", "BACK", "LED"]
    pins("SW1", "NEXT", "GND")
    pins("SW2", "BACK", "GND")
    if role == "tx":
        pins("J2", "GND", "BAT")
        pins("F1", "FUSED", "BAT")
        pins("Q1", "GND", "VIN", "FUSED")
        pins(
            "U2",
            "3V3",
            "LX2",
            "GND",
            "LX1",
            "VIN",
            "VINA",
            "GND",
            "VINA",
            "GND",
            "3V3",
            "GND",
        )
        pins("R21", "VINA", "VIN")
        pins("C7", "VINA", "GND")
        pins("L1", "LX2", "LX1")
        pins(
            "U3", "REG", "SCL", "SDA", "GND", "3V3", None, "LRA+", "GND", "LRA-", "3V3"
        )
        pins("J3", "LRA-", "LRA+")
        pins("SW3", "3V3", "HELD")
        pins("Q3", "BLOCK", "HELD", "BEAM")
        pins("U6", "EDGE", "3V3", "BLOCK", "GND", None, "VETO_N", "3V3", "3V3")
        pins("R16", "VETO_N", "GND")
        pins("U5", None, "FILTER", "GND", "EDGE", "3V3")
        pins(
            "U4",
            "GND",
            "GND",
            "GND",
            "INT1",
            "MOTION",
            "GND",
            "GND",
            "MOTION",
            None,
            None,
            None,
            "MOTION",
            "ISCL",
            "ISDA",
        )
        pins("J4", "BEAM", "GND")
        assert {r for r, p in actual.items() if "HELD" in p.values()} == {
            "SW3",
            "Q3",
            "R14",
            "R15",
        }
        assert {r for r, p in actual.items() if "VETO_N" in p.values()} == {
            "U1",
            "U6",
            "R16",
        }
        assert all(
            u[str(i)] == n
            for i, n in [
                (1, "VETO_N"),
                (29, "ISDA"),
                (30, "ISCL"),
                (31, "INT1"),
                (32, "PRESSED"),
            ]
        )
        assert set(u.values()).isdisjoint(
            {"BEAM", "HELD", "BLOCK", "EDGE", "FILTER", "MOTION", "VBUS"}
        )
        assert {r for r, p in actual.items() if "VBUS" in p.values()} == {"J1", "R7"}
        assert {r for r, p in actual.items() if "BEAM" in p.values()} == {"Q3", "J4"}
        # Exhaustive ideal-state traces. Analogue delays, faults and bounce require bench tests.
        for trace in itertools.product([(0, 0), (0, 1), (1, 0), (1, 1)], repeat=6):
            q = prev = blocked = False
            for down, clear_n in trace:
                if not clear_n:
                    q = False
                elif down and not prev:
                    q = True
                blocked = down and (blocked or not clear_n)
                beam = down and q
                assert not beam or (down and clear_n and not blocked)
                prev = down
    else:
        pins("J2", "GND", "3V3", "SDA", "SCL")
        pins("U2", "VBUS", "GND", "VBUS", None, "3V3")
    with (root / "assembly-bom.csv").open("w") as f:
        writer = csv.writer(f)
        writer.writerow(
            ["Designator", "MPN", "Footprint", "Comment", "Quantity", "Manufacturer"]
        )
        for mpn in sorted({parts[r][1] for r in targets}):
            refs = sorted(r for r in targets if parts[r][1] == mpn)
            writer.writerow(
                [
                    ",".join(refs),
                    mpn,
                    parts[refs[0]][2],
                    " / ".join(sorted({parts[r][0] for r in refs})),
                    len(refs),
                    manufacturer(mpn),
                ]
            )
    if role == "rx":
        oled_only(root)
        targets -= {"R11", "D3"}
    print(
        role,
        len(targets),
        "placements. ERC, DRC, parity, routing assertions and via drill checks passed.",
    )


if __name__ == "__main__":
    for role in ("tx", "rx"):
        parts = make_board(role)
        sheet(role, parts)
        verify(role, parts)
