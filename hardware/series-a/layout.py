"""Parametric Clikka rev A layouts. Coordinates in mm, top view, USB at +Y."""

import csv
import json
import re
import subprocess
import uuid
from pathlib import Path

USB_OVERHANG_MM = 1.0  # USB4105 shell face to board edge, both designs
G, V = "GND", "3V3"
F, B = "F.Cu", "B.Cu"


def uid(name):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "clikka.org/series-a/" + name))


def xy(x, y):
    return f"{x:.5f} {y:.5f}"


def net(n):
    if not n:
        return ""
    if n not in nets:
        nets.append(n)
    return f'(net {nets.index(n) + 1} "{n}")'


def route(n, *pts, w=0.2, l=F):
    net(n)
    for a, b in zip(pts, pts[1:]):
        if a != b:
            pcb.append(
                f'(segment(start {xy(*a)})(end {xy(*b)})(width {w})(layer "{l}")(net {nets.index(n) + 1}))'
            )


def via(n, x, y):
    net(n)
    pcb.append(f'(via(at {xy(x, y)})(size 0.55)(drill 0.25)(layers "F.Cu" "B.Cu")(net {nets.index(n) + 1}))')
    return x, y


def plane(n, start, end, w=0.32):
    route(n, start, via(n, *end), w=w)


def text(s, x, y, size=0.85):
    size = max(0.8, size)
    pcb.append(
        f'(gr_text "{s}"(at {xy(x, y)})(layer "F.SilkS")(effects(font(size {size} {size})(thickness 0.15))))'
    )


def part(ref, val, mpn, package, x, y, pads, angle=0, manual=False):
    """Pad tuples are number, net, dx, dy, width, height, optional drill."""
    path = uid(role + ref)
    if package == "NPTH":
        package += "_" + str(round(pads[0][4] * 10))
    if package.startswith("PTH") and pads[1][3] != 0:
        package += "V"
    library = Path("Clikka.pretty")
    library.mkdir(exist_ok=True)
    fields = {"Reference": ref, "Value": val, "MPN": mpn}
    pins = {}
    kind = "through_hole" if manual else "smd"
    if ref.startswith("H"):
        kind += " board_only exclude_from_bom exclude_from_pos_files"
    out = [f'(footprint "Clikka:{package}"(layer "F.Cu")(uuid "{path}")(at {xy(x, y)} {angle})(attr {kind})']
    for i, (field, v) in enumerate(fields.items()):
        out.append(
            f'(property "{field}" "{v}"(at 0 {i * 1.3} 0)(layer "F.Fab")(hide yes)(effects(font(size .65 .65)(thickness .1))))'
        )
    x1 = min(a[2] - a[4] / 2 for a in pads)
    x2 = max(a[2] + a[4] / 2 for a in pads)
    y1 = min(a[3] - a[5] / 2 for a in pads)
    y2 = max(a[3] + a[5] / 2 for a in pads)
    if package == "Wio_S3_IPEX":
        x1, x2 = -10.8, 10.8
    if package == "USB4105":
        y2 = 3.675
    if package == "B3U":
        y1, y2 = -1.25, 1.25
    if package == "SPM3015":
        y1, y2 = -1.55, 1.55
    for layer, m in [("F.CrtYd", 0.1), ("F.Fab", 0)]:
        out.append(
            f'(fp_rect(start {xy(x1 - m, y1 - m)})(end {xy(x2 + m, y2 + m)})(stroke(width .05)(type default))(fill none)(layer "{layer}"))'
        )
    if not ref.startswith("H"):
        out.append(
            f'(fp_circle(center {xy(*pads[0][2:4])})(end {xy(pads[0][2] + 0.11, pads[0][3])})(stroke(width .06)(type default))(fill solid)(layer "F.Fab"))'
        )
    out.append(f'(path "/{path}")')
    for num, n, a, b, s, t, *d in pads:
        if num != "":
            assert str(num) not in pins or pins[str(num)] == n
            pins[str(num)] = n
            if not n:
                from pin_names import PINS

                label = PINS["Schmitt" if ref == "U5" else package].split()[len(pins) - 1]
                n = f"unconnected-({ref}-{label}-Pad{num})"
        if d:
            shape = "thru_hole oval" if num != "" else "np_thru_hole circle"
            extra = f'(drill {d[0]})(layers "*.Cu" "*.Mask")'
        else:
            shape = "smd rect"
            paste = "" if (ref, num) in [("U1", 39), ("U2", 11)] or manual else ' "F.Paste"'
            extra = f'(layers "F.Cu" "F.Mask"{paste})'
        out.append(f'(pad "{num}" {shape}(at {xy(a, b)} {angle})(size {xy(s, t)}){extra}{net(n)})')
        if (ref, num) in [("U1", 39), ("U2", 11)]:
            for i in [-1, 1]:
                for j in [-1, 1]:
                    out.append(
                        f'(pad "" smd rect(at {xy(a + i * s / 4, b + j * t / 4)})(size {xy(0.39 * s, 0.39 * t)})(layers "F.Paste"))'
                    )
    pcb.append("".join(out) + ")")
    raw = "".join(a for a in out[4:] if not a.startswith("(path"))
    raw = re.sub(r'\(net [0-9]+ "[^"]+"\)', "", raw)
    raw = raw.replace(f" {angle})(size", " 0)(size")
    (library / (package + ".kicad_mod")).write_text(
        f'(footprint "{package}"(version 20240108)(generator "clikka")(layer "F.Cu")(attr {kind})' + raw + ")"
    )
    if pins:
        parts[ref] = (val, mpn, package, x, y, angle, manual, pins)


def pair(r, val, mpn, fp, x, y, n1, n2, pitch, a, b, rot=0):
    part(r, val, mpn, fp, x, y, [(1, n1, -pitch / 2, 0, a, b), (2, n2, pitch / 2, 0, a, b)], rot)


def res(i, val, x, y, a, b, rot=0):
    # Yageo 1%
    pair(
        "R" + str(i),
        val,
        "RC0603FR-07"
        + {
            "10k": "10K",
            "47k": "47K",
            "4k7": "4K7",
            "5k1": "5K1",
            "1k": "1K",
            "100k": "100K",
            "100": "100R",
            "22": "22R",
            "0": "0R",
            "2k7": "2K7",
        }[val]
        + "L",
        "R0603",
        x,
        y,
        a,
        b,
        1.6,
        0.85,
        0.84,
        rot,
    )


def cap(i, val, x, y, a, rot=0):
    mpn = {"100n": "GRM188R71H104KA93D", "1u": "GRM188R71A105KA61D", "10u": "GRM21BR61A106KE19L"}[val]
    big = val == "10u"
    pair(
        "C" + str(i),
        val,
        mpn,
        "C0805" if big else "C0603",
        x,
        y,
        a,
        G,
        2 if big else 1.6,
        1 if big else 0.85,
        1.4 if big else 0.9,
        rot,
    )


def key(i, name, x, y, a, b=G):
    pair("SW" + str(i), name, "B3U-1000P", "B3U", x, y, a, b, 3.4, 0.9, 1.7)
    if b == G:
        a1 = x - 1.7
        res(11 + i, "2k7", a1 - 2.2 if tx else a1 + 0.8, y + 3.4, a, V, 180 if tx else 0)
        dx = a1 - 1.4 if tx else a1
        route(a, (a1, y), (a1, y + 2), (dx, y + 3.4))
        t = dx + (-1.6 if tx else 1.6)
        plane(V, (t, y + 3.4), (t, y + 4.8))
        plane(G, (x + 1.7, y), (x + 4.65, y) if tx else (x + 1.7, y + 1.55))


def wires(i, name, x, y, ns, vertical=False):
    part(
        "J" + str(i),
        name,
        "wire ends",
        "PTH" + str(len(ns)),
        x,
        y,
        [
            (j + 1, n, 0 if vertical else j * 2.54, j * 2.54 if vertical else 0, 1.85, 1.85, 1)
            for j, n in enumerate(ns)
        ],
        manual=True,
    )


def radio(c, h):
    x, y = c - 4.77, h - 28
    ns = {
        2: "SDA",
        3: "SCL",
        4: "NEXT",
        5: "BACK",
        6: "LED",
        14: "BOOT",
        15: "EN",
        16: G,
        17: G,
        19: G,
        20: G,
        21: V,
        22: G,
        23: G,
        33: "DM",
        34: "DP",
        36: G,
        38: G,
        39: G,
    }
    if tx:
        ns.update({35: "USB_N", 1: "VETO_N", 29: "ISDA", 30: "ISCL", 31: "INT1", 32: "PRESSED"})
    pads = [
        (
            i,
            ns.get(i),
            round((10 - i if i <= 19 else i - 29) * 1.06, 2),
            -8.26 if i <= 19 else 8.26,
            0.7,
            1.3,
        )
        for i in range(1, 39)
    ]
    pads.append((39, G, 1.37525, -1.57015, 4.74, 3.79))
    part("U1", "Wio-S3", "100020327", "Wio_S3_IPEX", x, y, pads)
    text("1", x + 10.6, y - 8.2, 0.7)
    for dx in [-6.36, -7.42, -9.54]:
        plane(G, (x + dx, y - 8.26), (x + dx, y - 7))
    for dx in [-9.54, -7.42, -6.36, 7.42, 9.54]:
        plane(G, (x + dx, y + 8.26), (x + dx, y + 7))
    for dx in [-1.65, 4.42]:
        plane(G, (x + 1.37, y - 1.57), (x + dx, y - 1.57), 0.6)
    a = x - 8.48
    plane(V, (a, y + 8.26), (a, y + 7), 0.55)
    cap(1, "100n", a + 0.8, y + 10.2, V)
    cap(2, "10u", a + 1, y + 12.2, V)
    route(V, (a, y + 8.26), (a, y + 12.2), w=0.55)
    route(G, (a + 1.6, y + 10.2), (a + 2, y + 12.2), w=0.4)
    plane(G, (a + 2, y + 12.2), (a + 3.1, y + 12.2))
    # Reset RC and two recovery pads, short to ground for ROM download.
    for i, n, dx in [(1, "EN", -5.3), (2, "BOOT", -4.24)]:
        k = x + dx
        u = k + (-1 if i == 1 else 1)
        res(i, "10k", u, y - 12, n, V, 90)
        route(n, (k, y - 8.26), (k, y - 9.5), (u, y - 10.5), (u, y - 11.2))
        plane(V, (u, y - 12.8), (u, y - 13.85))
        part("TP" + str(i), n, "bare", "Probe", u, y - 16, [(1, n, 0, 0, 1.6, 1.6)], manual=True)
        s = -1 if i == 1 else 1
        route(n, (u, y - 11.2), (u + 1.2 * s, y - 12.4), (u + 1.2 * s, y - 14.8), (u, y - 16))
        text(n, u, y - 17.8, 0.68)
    cap(3, "1u", x - 9, y - 11.2, "EN", 180)
    route("EN", (x - 6.3, y - 11.2), (x - 8.2, y - 11.2))
    plane(G, (x - 9.8, y - 11.2), (x - 10.8, y - 11.2))
    part("TP3", "GND", "bare", "Probe", x - 9.7, y - 16, [(1, G, 0, 0, 1.6, 1.6)], manual=True)
    plane(G, (x - 9.7, y - 16), (x - 9.7, y - 14.6))
    text("GND", x - 9.7, y - 17.8, 0.68)
    text("CLIKKA   " + role.upper() + "  A1", c, h - 13, 0.78)


def usb(c, h):
    y = h - 3.675 + USB_OVERHANG_MM
    pads = [("", None, d * 2.89, -2.605, 0.65, 0.65, 0.65) for d in (-1, 1)]
    for s in (-1, 1):
        pads += [
            ("SH", G, s * 4.32, -3.105, 1, 2.1, "oval 0.6 1.7"),
            ("SH", G, s * 4.32, 1.075, 1, 1.8, "oval 0.6 1.4"),
        ]
    for p, n, d in [
        ("A1", G, -3.2),
        ("A4", "VBUS", -2.4),
        ("B8", None, -1.75),
        ("A5", "CC1", -1.25),
        ("B7", "D-", -0.75),
        ("A6", "D+", -0.25),
        ("A7", "D-", 0.25),
        ("B6", "D+", 0.75),
        ("A8", None, 1.25),
        ("B5", "CC2", 1.75),
        ("A9", "VBUS", 2.4),
        ("A12", G, 3.2),
    ]:
        pads.append((p, n, d, -3.68 - (0.05 if n == G else 0), 0.6 if abs(d) > 2 else 0.3, 1.15))
    part("J1", "USB-C", "USB4105-GF-A", "USB4105", c, y, pads)
    t = y - 3.68
    route("D-", (c - 0.75, t), (c - 0.75, t + 0.87), (c + 0.25, t + 0.87), (c + 0.25, t), w=0.16)
    route("D+", (c - 0.25, t), (c - 0.25, t - 0.88), (c + 0.75, t - 0.88), (c + 0.75, t), w=0.16)
    for s, n, m, i in [(-1, "D-", "DM", 1), (1, "D+", "DP", 2)]:
        u = c + s * 0.53
        res(i + 2, "22", u, h - 17, m, n, -90)
        route(m, (u, h - 19.74), (u, h - 17.8))
        pair(
            "D" + str(i),
            "USB ESD",
            "ESD9L5.0ST5G",
            "SOD923",
            c + s * 0.89,
            h - 10.4,
            n,
            G,
            0.84,
            0.36,
            0.25,
            180 if s < 0 else 0,
        )
        plane(G, (c + s * 1.31, h - 10.4), (c + s * 2, h - 10.4), 0.2)
        route(
            n,
            (u, h - 16.2),
            (c + s * 0.23, h - 15.9),
            (c + s * 0.23, h - 10.64),
            (c + s * 0.75, h - 10.12),
            (c + s * 0.75, t),
            w=0.2,
        )
        route(G, (c + s * 3.2, t), (c + s * 4.32, t), w=0.36)
        k = c + (-1.25 if s < 0 else 1.75)
        res(i + 4, "5k1", c + s * 4.15, h - 11.4, "CC" + str(i), G, 180 if s < 0 else 0)
        route(
            "CC" + str(i),
            (k, t),
            (k, h - 8.6 + USB_OVERHANG_MM),
            (c + s * 3.35, h - (10.2 if s > 0 else 10.7) + USB_OVERHANG_MM),
            (c + s * 3.35, h - 11.4),
            w=0.16,
        )
        plane(G, (c + s * 4.95, h - 11.4), (c + s * 6, h - 11.4))
        route(
            "VBUS",
            (c + s * 2.4, t),
            (c + s * 2.23, t + 0.17),
            (c + s * 2.23, h - 4.5 + USB_OVERHANG_MM),
            w=0.21,
        )
    route("VBUS", (c - 2.23, h - 4.5 + USB_OVERHANG_MM), (c + 2.23, h - 4.5 + USB_OVERHANG_MM), w=0.48)
    via("VBUS", c + 1.5, h - 4.5 + USB_OVERHANG_MM)


def usb_supply(c, h):
    # RX bus powered. TX senses VBUS through an NPN, no path to AAA.
    if tx:
        x, y = c + 11, h - 12
        part(
            "Q2",
            "VBUS sense",
            "MMBT3904LT1G",
            "SOT23",
            x,
            y,
            [
                (1, "BASE", -0.94, -0.95, 1.47, 0.6),
                (2, G, -0.94, 0.95, 1.47, 0.6),
                (3, "USB_N", 0.94, 0, 1.47, 0.6),
            ],
        )
        res(7, "47k", x - 3.6, y - 0.15, "BASE", "VBUS", -90)
        route("BASE", (x - 0.94, y - 0.95), (x - 3.6, y - 0.95))
        plane(G, (x - 0.94, y + 0.95), (x - 0.94, y + 2.05))
        res(8, "10k", x + 0.94, y - 2.7, "USB_N", V, 90)
        plane(V, (x + 0.94, y - 3.5), (x + 0.94, y - 4.55))
        route(
            "USB_N",
            (x + 0.94, y),
            (x + 0.94, y - 1.9),
            (x - 1.2, y - 4.04),
            (x - 3.55, y - 4.04),
            (c + 1.59, h - 18.2),
            (c + 1.59, h - 19.74),
        )
        end = via("VBUS", x - 3.6, y + 1.75)
        route("VBUS", (x - 3.6, y + 0.65), end)
    else:
        x, y = c + 14, h - 10
        part(
            "U2",
            "3.3V LDO",
            "AP2112K-3.3TRG1",
            "SOT23_5",
            x,
            y,
            [
                (1, "VBUS", -1.14, -0.95, 1.32, 0.6),
                (2, G, -1.14, 0, 1.32, 0.6),
                (3, "VBUS", -1.14, 0.95, 1.32, 0.6),
                (4, None, 1.14, 0.95, 1.32, 0.6),
                (5, V, 1.14, -0.95, 1.32, 0.6),
            ],
        )
        cap(4, "1u", x - 3.45, y - 0.15, "VBUS", -90)
        cap(5, "10u", x + 3.6, y + 0.05, V, -90)
        route(
            "VBUS",
            (x - 3.45, y - 0.95),
            (x - 1.14, y - 0.95),
            (x, y - 0.95),
            (x, y + 0.95),
            (x - 1.14, y + 0.95),
            w=0.4,
        )
        route(G, (x - 1.14, y), (x - 2.1, y), (x - 2.75, y + 0.65), (x - 3.45, y + 0.65), w=0.32)
        plane(G, (x - 3.45, y + 0.65), (x - 2.35, y + 1.75))
        route(V, (x + 1.14, y - 0.95), (x + 3.6, y - 0.95), w=0.45)
        plane(V, (x + 3.6, y - 0.95), (x + 3.6, y - 2.1), 0.45)
        plane(G, (x + 3.6, y + 1.05), (x + 3.6, y + 2.3))
        end = via("VBUS", x - 3.45, y - 2.1)
        route("VBUS", (x - 3.45, y - 0.95), end, w=0.42)
    route("VBUS", (c + 1.5, h - 4.5 + USB_OVERHANG_MM), (end[0], h - 4.5 + USB_OVERHANG_MM), end, l=B, w=0.48)


def buck():
    x, y = 28, 45
    ns = [V, "LX2", G, "LX1", "VIN", "VINA", G, "VINA", G, V]
    pads = [
        (i + 1, n, -1.4 if i < 5 else 1.4, (i - 2 if i < 5 else 7 - i) * 0.5, 0.6, 0.24)
        for i, n in enumerate(ns)
    ]
    part("U2", "Buck boost 3V3", "TPS63001DRCR", "DRC10", x, y, pads + [(11, G, 0, 0, 1.65, 2.4)])
    text("1", 26, 43.4, 0.65)
    pair("L1", "2.2uH", "SPM3015T-2R2M-LR", "SPM3015", 24.1, y, "LX2", "LX1", 2.6, 1.1, 1.8, -90)
    for s, n in [(-1, "LX2"), (1, "LX1")]:
        route(
            n,
            (26.6, y + s * 0.5),
            (26.18, y + s * 0.5),
            (25.38, y + s * 1.3),
            (24.1, y + s * 1.3),
            w=0.30,
        )
    route(G, (26.6, y), (28, y), w=0.24)
    # Central pad thermal escape; no open via under paste.
    for dy in [-1.75, 1.75]:
        plane(G, (28, 45), (28, 45 + dy), 0.45)
    for dy in [-0.5, 0.5]:
        route(G, (29.4, 45 + dy), (28, 45 + dy), w=0.23)
    cap(4, "10u", 25.6, 48, "VIN", 180)
    cap(5, "10u", 25.6, 42, V, 180)
    cap(6, "10u", 25.6, 40, V, 180)
    cap(7, "100n", 31.45, 44.35, "VINA")
    route(V, (26.6, 44), (26.6, 40), w=0.38)
    route(V, (29.4, 44), (29.4, 43.15), (28.55, 42.55), (26.6, 42.55), w=0.24)
    plane(V, (26.6, 42), (28.1, 42), 0.5)
    plane(V, (26.6, 40), (28.1, 40), 0.5)
    route(G, (24.6, 40), (24.6, 42), w=0.5)
    for yy in [40, 42, 48]:
        plane(G, (24.6, yy), (23.75, yy), 0.48)
    # TI TPS63001 fixed 3.3 V reference. Filter VINA through 100 ohms and 100 nF.
    # EN follows the filtered input. PS/SYNC is grounded for power-save mode.
    res(21, "100", 31.0, 46.6, "VINA", "VIN", -90)
    route("VIN", (26.6, 46), (26.6, 46.5), w=0.34)
    route("VIN", (26.6, 46.5), (26.6, 48), (30.4, 48), (31.0, 47.4), w=0.48)
    route("VINA", (29.4, 45), (30.65, 45), (30.65, 44.35), w=0.24)
    route("VINA", (30.65, 45), (31, 45.35), (31, 45.8), (30.8, 46), (29.4, 46), w=0.25)
    plane(G, (32.25, 44.35), (33.35, 44.35))
    # Drain faces cells. Source to load, gate grounded.
    part(
        "Q1",
        "Reverse battery",
        "DMP1045U-7",
        "SOT23",
        28,
        51,
        [
            (1, G, -0.94, -0.95, 1.47, 0.6),
            (2, "VIN", -0.94, 0.95, 1.47, 0.6),
            (3, "FUSED", 0.94, 0, 1.47, 0.6),
        ],
    )
    plane(G, (27.06, 50.05), (25.7, 50.05))
    route(
        "VIN",
        (27.06, 51.95),
        (24.6, 51.95),
        (23.8, 51.15),
        (23.8, 49.1),
        (26.6, 49.1),
        (26.6, 48),
        w=0.5,
    )
    pair("F1", "1A fast", "0467001.NR", "Fuse0603", 31.4, 53, "FUSED", "BAT", 1.6, 0.9, 1, -90)
    route("FUSED", (28.94, 51), (30.2, 51), (31.4, 52.2), w=0.55)
    wires(2, "2xAAA", 28.86, 57.5, [G, "BAT"])
    route("BAT", (31.4, 53.8), (31.4, 57.5), w=0.55)
    text("BAT -   +", 30, 55.75)


def haptics():
    x, y = 27, 27
    ns = ["REG", "SCL", "SDA", G, V, None, "LRA+", G, "LRA-", V]
    part(
        "U3",
        "LRA driver",
        "DRV2605LDGSR",
        "VSSOP10",
        x,
        y,
        [
            (i + 1, n, -2.2 if i < 5 else 2.2, (i - 2 if i < 5 else 7 - i) * 0.5, 1.45, 0.3)
            for i, n in enumerate(ns)
        ],
    )
    text("1", 23.5, 25.7, 0.65)
    wires(3, "LRA", 33, 25.73, ["LRA-", "LRA+"], True)
    text("- M +", 32.1, 30.7, 0.72)
    for s, n in [(-1, "LRA-"), (1, "LRA+")]:
        route(
            n,
            (29.2, 27 + s * 0.5),
            (30.1, 27 + s * 0.5),
            (30.87, 27 + s * 1.27),
            (31.77, 27 + s * 1.27),
            (33, 27 + s * 1.27),
            w=0.24,
        )
    plane(G, (29.2, 27), (30.55, 27), 0.22)
    cap(8, "1u", 30, 23.8, V)
    route(V, (29.2, 26), (29.2, 23.8), w=0.3)
    plane(V, (29.2, 23.8), (29.2, 22.65))
    plane(G, (30.8, 23.8), (30.8, 22.65))
    cap(9, "1u", 24, 23.8, "REG", 180)
    plane(G, (23.2, 23.8), (23.2, 22.65))
    route("REG", (24.8, 26), (24.8, 23.8))
    plane(G, (24.8, 27.5), (26.15, 27.5), 0.2)
    plane(V, (24.8, 28), (24.8, 29.15), 0.25)
    for n, yy, k, dx in [("SCL", 26.5, 20.65, 0), ("SDA", 27, 21.71, 1)]:
        a = via(n, k, yy + (0.2 if dx else 0))
        route(n, (24.8, yy), a)
        route(n, (k, 68), a, l=B)
        res(9 + dx, "4k7", k, 32, n, V, -90)
        plane(V, (k, 32.8), (k + (1 if dx else -1), 33.8))
        plane(n, (k, 31.2), (k, 30.1), 0.2)


def status(x, y):
    res(11, "1k", x - 3.4, y, "LED", "LIT")
    pair("D3", "Green", "LTST-C190KGKT", "LED0603", x, y, G, "LIT", 1.6, 0.9, 0.95, 180)
    plane(G, (x + 0.8, y), (x + 1.9, y))
    route("LIT", (x - 2.6, y), (x - 0.8, y))
    text("K", x + 0.8, y - 1.3, 0.65)
    return via("LED", x - 5.35, y)


def controls(c, h):
    # Module GPIO38/39/40/41/42
    for i, n in enumerate(["SDA", "SCL", "NEXT", "BACK", "LED"]):
        k = c + 3.71 - i * 1.06
        if n == "SCL" and not tx:
            route(n, (k, h - 36.26), (k, h - 38))
        else:
            plane(n, (k, h - 36.26), (k, h - 38), 0.2)
    if tx:
        key(1, "Next", 18, 39, "NEXT")
        key(2, "Back", 18, 58, "BACK")
        interlock()
        imu()
        a = status(11, 10)
        route("LED", a, (6.8, 10))
        route("LED", (17.47, 68), (17.47, 66), (13.47, 62), (4, 52.53), (4, 11.65), a, l=B)
        route("BACK", (18.53, 68), (18.53, 61), (16.3, 58.77), via("BACK", 16.3, 56.5), l=B)
        route("BACK", (16.3, 56.5), (16.3, 58))
        route("NEXT", (19.59, 68), (19.59, 43), (16.3, 39.71), via("NEXT", 16.3, 37.5), l=B)
        route("NEXT", (16.3, 37.5), (16.3, 39))
        for label, y in [("HOLD", 19), ("NEXT", 39), ("BACK", 58)]:
            text(label, 11, y)
    else:
        key(1, "Select", 46, 44, "NEXT")
        key(2, "Menu", 7, 44, "BACK")
        text("SELECT", 46, 41)
        text("MENU", 7, 41)
        a = status(43, 51)
        route("LED", a, (38.8, 51))
        route("LED", (26.47, 46), (26.47, 48), (29.47, 51), a, l=B)
        route("NEXT", (28.59, 46), (28.59, 47), (29.59, 48), (39.3, 48), via("NEXT", 44.3, 42.45), l=B)
        route("NEXT", (44.3, 42.45), (44.3, 44))
        route("BACK", (27.53, 46), (27.53, 43), (21.53, 37), (10.75, 37), via("BACK", 5.3, 42.45), l=B)
        route("BACK", (5.3, 42.45), (5.3, 44))
        wires(2, "OLED QT", 47, 12, [G, V, "SDA", "SCL"], True)
        for i, n in enumerate([G, V, "SDA", "SCL"]):
            text(n, 51, 12 + i * 2.54, 0.72)
        for i, n in enumerate(["SDA", "SCL"]):
            k = 30.71 - i * 1.06
            j = 17.08 + i * 2.54
            route(n, (k, 46), (k, 28 + i * 4), (k + 28 + i * 4 - j, j), (47, j), l=F if i else B)
        for i in [-1, 1]:
            for j in [-1, 1]:
                hole(c + i * 15.25, 20 + j * 14, 2.7)


def interlock():
    # SW3 is the only source of laser power. U5 is a Schmitt buffer.
    # U6 clocks a one at the filtered press. CLR low is dominant.
    key(3, "Motion / optional laser", 18, 19, V, "HELD")
    plane(V, (16.3, 19), (15.15, 19))
    part(
        "Q3",
        "Optical cutoff",
        "DMP1045U-7",
        "SOT23",
        24,
        16,
        [
            (1, "BLOCK", -0.94, -0.95, 1.47, 0.6),
            (2, "HELD", -0.94, 0.95, 1.47, 0.6),
            (3, "BEAM", 0.94, 0, 1.47, 0.6),
        ],
    )
    wires(4, "Optical option DNF", 28, 14, ["BEAM", G])
    route("BEAM", (24.94, 16), (26, 16), (28, 14), w=0.35)
    text("+ LAS -", 29.27, 11.9)
    route("HELD", (19.7, 19), (21.01, 19), (23.06, 16.95), w=0.35)
    res(14, "2k7", 22.5, 20, "HELD", G)
    route("HELD", (21.01, 19), (21.7, 19.69), (21.7, 20))
    plane(G, (23.3, 20), (24.4, 20))
    res(15, "47k", 17.8, 15, "FILTER", "HELD")
    route("HELD", (18.6, 15), (19.7, 16.1), (19.7, 19))
    cap(10, "100n", 14.1, 15, "FILTER", 180)
    route("FILTER", (17, 15), (14.9, 15))
    plane(G, (13.3, 15), (12.2, 15))
    part(
        "U5",
        "Schmitt buffer",
        "SN74LVC1G17DBVR",
        "SOT23_5",
        16.5,
        10,
        [
            (1, None, -1.14, -0.95, 1.32, 0.6),
            (2, "FILTER", -1.14, 0, 1.32, 0.6),
            (3, G, -1.14, 0.95, 1.32, 0.6),
            (4, "EDGE", 1.14, 0.95, 1.32, 0.6),
            (5, V, 1.14, -0.95, 1.32, 0.6),
        ],
    )
    route("FILTER", (15.36, 10), (14.25, 10), (14.25, 13.35), (14.9, 14), (14.9, 15))
    plane(G, (15.36, 10.95), (15.36, 12))
    cap(11, "100n", 16.84, 7, V, 180)
    route(V, (17.64, 9.05), (17.64, 7))
    plane(V, (17.64, 7), (17.64, 5.95))
    plane(G, (16.04, 7), (16.04, 5.95))
    ns = ["EDGE", V, "BLOCK", G, None, "VETO_N", V, V]
    part(
        "U6",
        "Press latch",
        "SN74LVC1G74DCUR",
        "DCU8",
        22,
        8,
        [
            (i + 1, n, -1.55 if i < 4 else 1.55, (i - 1.5 if i < 4 else 5.5 - i) * 0.5, 0.85, 0.3)
            for i, n in enumerate(ns)
        ],
    )
    text("1", 19.6, 6.3)
    cap(12, "100n", 24.35, 5.2, V)
    plane(G, (25.15, 5.2), (26.25, 5.2))
    route(V, (23.55, 7.75), (23.55, 5.2))
    plane(V, (23.55, 5.2), (22.45, 5.2))
    plane(V, (20.45, 7.75), (21.45, 7.63), 0.18)
    plane(G, (20.45, 8.75), (20.45, 9.75), 0.18)
    route("BLOCK", (20.45, 8.25), (22, 8.25), (22, 13.99), (23.06, 15.05))
    route("EDGE", (17.64, 10.95), (18.85, 9.74), (18.85, 7.25), (20.45, 7.25))
    res(16, "10k", 26.6, 8.25, "VETO_N", G)
    plane(G, (27.4, 8.25), (28.5, 8.25))
    route("VETO_N", (23.55, 8.25), (25.8, 8.25), via("VETO_N", 25.8, 9.45))
    route(
        "VETO_N",
        (25.8, 9.45),
        (29, 9.45),
        (35.1, 15.55),
        (35.1, 57.9),
        (33.1, 59.9),
        (24.67, 59.9),
        (22.77, 61.8),
        via("VETO_N", 22.77, 68),
        l=B,
    )
    route("VETO_N", (22.77, 68), (22.77, 69.74))
    # Switched rail and dedicated open-drain bus. No permanent bus pull-ups to 3V3.
    pair("R17", "180", "RC0603FR-07180RL", "R0603", 19.5, 12, "EDGE", "MOTION", 1.6, 0.85, 0.84)
    route("EDGE", (17.64, 10.95), (18.69, 12), (18.7, 12))
    route("MOTION", (20.3, 12), via("MOTION", 20.3, 13.3))
    route(
        "MOTION",
        (20.3, 13.3),
        (24, 13.3),
        (34.32, 23.62),
        (34.32, 30.98),
        via("MOTION", 33.9, 31.4),
        l=B,
    )
    route("MOTION", (33.9, 31.4), (34.7, 32.2), (34.7, 63.5), (33.2, 65), (31.5, 65))


def imu():
    # ST DS12814 figure 28, mode 1 with SA0 low.
    ns = [G, G, G, "INT1", "MOTION", G, G, "MOTION", None, None, None, "MOTION", "ISCL", "ISDA"]
    loc = [(-1.1625, j * 0.5 - 0.75, 0.625, 0.3) for j in range(4)]
    loc += [(j * 0.5 - 0.5, 0.9125, 0.3, 0.625) for j in range(3)]
    loc += [(1.1625, 0.75 - j * 0.5, 0.625, 0.3) for j in range(4)]
    loc += [(0.5 - j * 0.5, -0.9125, 0.3, 0.625) for j in range(3)]
    part(
        "U4",
        "6-axis IMU",
        "LSM6DSOXTR",
        "LGA14",
        28,
        65,
        [(j + 1, n, *loc[j]) for j, n in enumerate(ns)],
    )
    text("1", 25.8, 63.5)
    route(G, (26.8375, 64.25), (26.8375, 65.25))
    plane(G, (26.8375, 64.75), (25.7, 64.75), 0.2)
    route(G, (28, 65.9125), (28.5, 65.9125))
    plane(G, (28.5, 65.9125), (28.5, 66.96), 0.2)
    cap(13, "100n", 26.7, 67.6, "MOTION", 180)
    route("MOTION", (27.5, 65.9125), (27.5, 67.6))
    plane(G, (25.9, 67.6), (24.8, 67.6))
    cap(14, "100n", 31.5, 65.8, "MOTION", -90)
    plane(G, (31.5, 66.6), (31.5, 67.7))
    route("MOTION", (29.1625, 65.75), (30.05, 65.75), (30.8, 65), (31.5, 65))
    route("MOTION", (31.5, 65), (31.5, 63), (28.5, 63), (28.5, 64.0875))
    route("MOTION", (31.5, 65), (30.15, 66.35), (30.15, 68.45), (29.55, 69.05), (27.5, 69.05), (27.5, 67.6))
    for i, n in enumerate(["ISDA", "ISCL"]):
        k = 27.5 + 0.5 * i
        j = 26.75 + 1.4 * i
        res(18 + i, "4k7", j, 60.8, n, "MOTION", 90)
        route(n, (k, 64.0875), (k, 63), (j, 62.25), via(n, j, 62.25), (j, 61.6))
    route("MOTION", (26.75, 60), (28.15, 60), (30, 60), (31.5, 61.5), (31.5, 63))
    plane("INT1", (26.8375, 65.75), (25.45, 65.75), 0.2)
    res(20, "10k", 32.5, 70, "MOTION", "PRESSED")
    route("MOTION", (29.55, 69.05), (30.75, 69.05), (31.7, 70))
    plane("PRESSED", (33.3, 70), (33.3, 71.1), 0.2)
    for i, n in enumerate(["ISDA", "ISCL", "INT1", "PRESSED"]):
        k = 13.23 + i * 1.06
        plane(n, (k, 86.26), (k, 84.9), 0.2)
        path = [
            [(13.23, 82.2), (23.3, 72.13), (23.3, 64.6), (25.65, 62.25), (26.75, 62.25)],
            [(14.29, 82.2), (24, 72.49), (24, 65.2), (26.15, 63.05), (27.35, 63.05), (28.15, 62.25)],
            [(15.35, 82.2), (25.45, 72.1), (25.45, 65.75)],
            [(16.41, 82.2), (27.51, 71.1), (33.3, 71.1)],
        ][i]
        route(n, (k, 84.9), *path, l=B)


def hole(x, y, d):
    part("H" + str(len(pcb)), "Mount", "M2", "NPTH", x, y, [("", None, 0, 0, d, d, d)], manual=True)


def make_board(name):
    global role, tx, pcb, parts, nets
    role = name
    tx = role == "tx"
    pcb, parts, nets = [], {}, []
    w, h = (36, 106) if tx else (54, 84)
    c = w / 2
    for x in [3, w - 3]:
        for y in [3, h - 3]:
            hole(x, y, 2.4)
    for a, b in [((0, 0), (w, 0)), ((w, 0), (w, h)), ((w, h), (0, h)), ((0, h), (0, 0))]:
        pcb.append(
            f'(gr_line(start {xy(*a)})(end {xy(*b)})(stroke(width 0.05)(type default))(layer "Edge.Cuts"))'
        )
    radio(c, h)
    usb(c, h)
    usb_supply(c, h)
    if tx:
        buck()
        haptics()
    controls(c, h)
    for n, l in [(G, "In1.Cu"), (V, "In2.Cu")]:
        pcb.append(
            f'(zone(net {nets.index(n) + 1})(net_name "{n}")(layer "{l}")(hatch edge .5)(connect_pads yes(clearance .25))(min_thickness .2)(fill yes(thermal_gap .3)(thermal_bridge_width .3))(polygon(pts(xy .4 .4)(xy {w - 0.4} .4)(xy {w - 0.4} {h - 0.4})(xy .4 {h - 0.4}))))'
        )
    root = Path(name)
    root.mkdir(exist_ok=True)
    (root / "fp-lib-table").write_text(
        '(fp_lib_table\n (version 7)\n (lib (name "Clikka")(type "KiCad")(uri "${KIPRJMOD}/../Clikka.pretty")(options "")(descr "Clikka rev A")))'
    )
    f = root / (name + ".kicad_pcb")
    header = """(kicad_pcb (version 20240108) (generator "clikka")(general(thickness 1.6))(paper "A4")
(layers (0 "F.Cu" signal)(1 "In1.Cu" power)(2 "In2.Cu" power)(31 "B.Cu" signal)
(34 "B.Paste" user "B.Paste")(35 "F.Paste" user "F.Paste")(36 "B.SilkS" user "B.Silkscreen")(37 "F.SilkS" user "F.Silkscreen")
(38 "B.Mask" user)(39 "F.Mask" user)(44 "Edge.Cuts" user)(47 "F.CrtYd" user)(48 "B.Fab" user)(49 "F.Fab" user))
(setup(pad_to_mask_clearance 0))"""
    f.write_text(header + "\n" + "\n".join(net(n) for n in nets) + "\n" + "\n".join(pcb) + "\n)")
    pro = {
        "board": {
            "design_settings": {
                "rules": {
                    "min_clearance": 0.15,
                    "min_track_width": 0.15,
                    "min_copper_edge_clearance": 0.3,
                    "min_hole_clearance": 0.2,
                    "min_via_diameter": 0.55,
                    "min_through_hole_diameter": 0.25,
                    "min_via_annular_width": 0.125,
                }
            }
        },
        "net_settings": {
            "classes": [
                {
                    "name": "Default",
                    "clearance": 0.15,
                    "track_width": 0.2,
                    "via_diameter": 0.55,
                    "via_drill": 0.25,
                }
            ]
        },
    }
    (root / (name + ".kicad_pro")).write_text(json.dumps(pro, indent=2))
    with (root / "bom.csv").open("w") as b, (root / "placement.csv").open("w") as p:
        bom, pos = csv.writer(b), csv.writer(p)
        bom.writerow(["Designator", "Comment", "Footprint", "MPN", "Assembly"])
        pos.writerow(["Designator", "Mid X", "Mid Y", "Layer", "Rotation"])
        for r, (v, m, pkg, x, y, rot, manual, _) in parts.items():
            bom.writerow([r, v, pkg, m, "Manual / no placement" if manual else "PCBA"])
            if not manual:
                pos.writerow([r, f"{x:.4f}mm", f"{-y:.4f}mm", "T", rot % 360])
    subprocess.run(
        [
            "kicad-cli",
            "pcb",
            "drc",
            "--refill-zones",
            "--save-board",
            "-o",
            str(root / "drc.txt"),
            str(f),
        ],
        check=True,
    )
    return parts


if __name__ == "__main__":
    for name in ["tx", "rx"]:
        make_board(name)
