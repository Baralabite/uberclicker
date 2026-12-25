"""Illustrative component housings referenced to Rev A footprints and real pad locations."""


def outline(p, name, pts, z, h, m, b):
    n = len(pts)
    vs = [(x, y, t) for t in [z, z + h] for x, y in pts]
    return model(
        p,
        name,
        (0, 0, 0),
        m,
        vs,
        [tuple(reversed(range(n))), tuple(range(n, n * 2))]
        + [(i, (i + 1) % n, (i + 1) % n + n, n + i) for i in range(n)],
        b,
    )


def module(p):
    box(p, "Wio S3 • module substrate", (0, 0, 0.5), (21.6, 16.5, 0.89), epoxy, 0.11)
    for s in [-1, 1]:
        for i in range(19):
            x = (i - 9) * 1.06
            box(p, "Castellation", (x, s * 8.201, 0.59), (0.55, 0.17, 0.83), gold, 0.055)
            box(p, "Plated land", (x, s * 7.93, 0.958), (0.55, 0.64, 0.045), gold, 0.018)
            box(p, "Reflow fillet", (x, s * 8.43, 0.211), (0.61, 0.74, 0.349), solder, 0.16)
    for d in [-1, 1]:
        a = group("IPEX", p, (9.04 * d, -5.1 * d, 0.93))
        box(a, "Insulator", (0, 0, 0.4), (2.68, 2.6, 0.82), bone, 0.18)
        for v in [-1, 1]:
            box(a, "Shroud tab", (0, v * 1.4, 0.34), (1.91, 0.6, 0.46), steel, 0.04)
            box(a, "Coax return", (1.27 * v, 0, 0.36), (0.36, 1.24, 0.75), brass, 0.03)
        for r, h, z, m in [
            (1.13, 0.68, 1.04, brass),
            (0.94, 0.05, 1.383, graphite),
            (0.80, 0.075, 1.393, bone),
            (0.284, 0.088, 1.432, brass),
            (0.133, 0.09, 1.44, rubber),
        ]:
            cyl(a, "Coax", (0, 0, z), r, h, m, 0.02)
        for i in range(3):
            box(a, "Matching", (d * (-2.31), 0.88 * (i - 1), 0.25), (0.79, 0.45, 0.48), solder, 0.04)
            box(a, "Matching", (d * (-2.31), 0.88 * (i - 1), 0.29), (0.51, 0.465, 0.45), epoxy, 0.036)
    pts = [
        (-10.24, -7.22),
        (6.37, -7.22),
        (6.37, -2.17),
        (10.24, -2.17),
        (10.24, 7.22),
        (-6.37, 7.22),
        (-6.37, 2.17),
        (-10.24, 2.17),
    ]
    outline(p, "Folded shield", pts, 0.96, 2.31, alloy, 0.22)
    pts = [
        (-9.64, -6.66),
        (5.92, -6.66),
        (5.92, -1.67),
        (9.66, -1.67),
        (9.66, 6.66),
        (-5.9, 6.66),
        (-5.9, 1.67),
        (-9.64, 1.67),
    ]
    outline(p, "Module label", pts, 3.27, 0.045, bone, 0.022)
    label(p, (0.52, 4.93, 3.329), "seeed studio", 2.13, rubber)
    label(p, (0.34, 2.81, 3.329), "Wio-S3", 1.88, epoxy)
    label(p, (-0.77, 0.22, 3.329), "ESP32-S3   /   SX1262", 0.89, epoxy, mono)
    label(p, (-0.93, -5.16, 3.329), "16 MB     8 MB     IPEX", 0.84, epoxy, mono)
    for x, y, k in [(8, 2.54, "915 MHz"), (-8, -2.57, "2.4 GHz")]:
        label(p, (x, y, 3.328), k, 1.06, epoxy, font, (0, 0, -90 if x > 0 else 90))
    # Fine identification stripes for scale. No certification marks.
    rng = random.Random(36)
    for i in range(57):
        box(
            p,
            "ID strip",
            (-6.1 + i * 0.193, -2.55, 3.326),
            (rng.choice([0.045, 0.09, 0.13]), 1.86, 0.01),
            rubber,
        )


def tactile(p):
    box(p, "Tactile switch", (0, 0, 0.45), (3, 2.48, 0.9), epoxy, 0.13)
    box(p, "Retainer", (0, 0, 0.985), (2.96, 2.48, 0.24), steel, 0.115)
    cyl(p, "Collar", (0, 0, 1.112), 0.82, 0.11, graphite, 0.048)
    cyl(p, "Actuator", (0, 0, 1.32), 0.645, 0.56, rubber, 0.09)
    for side in [-1, 1]:
        for y in [-0.86, 0.86]:
            cyl(p, "Rivet", (1.06 * side, y, 1.122), 0.154, 0.058, graphite, 0.02, n=20)
        box(p, "Tab", (side * 1.55, 0, 0.145), (0.63, 1.35, 0.29), solder, 0.06)


def small(p, name, ref, pads):
    if name in ("R0603", "C0603", "C0805", "LED0603", "SOD923", "Fuse0603"):
        w, d, h = {
            "C0805": (2, 1.25, 1.25),
            "C0603": (1.6, 0.8, 0.78),
            "R0603": (1.6, 0.8, 0.465),
            "LED0603": (1.6, 0.8, 0.83),
            "SOD923": (0.8, 0.61, 0.39),
            "Fuse0603": (1.6, 0.8, 0.56),
        }[name]
        m = ceramic if ref[0] == "C" else bone if name in ("Fuse0603", "LED0603") else epoxy
        box(p, name, (0, 0, h / 2 + 0.055), (w * 0.84, d, h), m, 0.05)
        for s in [-1, 1]:
            box(
                p,
                "End cap",
                (w * 0.419 * s, 0, h / 2 + 0.035),
                (w * 0.18, d + 0.016, h + 0.014),
                solder,
                0.04,
            )
            box(p, "Solder", (w * 0.492 * s, 0, 0.119), (w * 0.27, d + 0.025, 0.205), solder, 0.083)
        if name == "LED0603":
            box(p, "Die", (0, 0, h + 0.088), (0.6, 0.53, 0.15), bright, 0.055)
        if name == "R0603":
            mark = {
                "R11": "102",
                "R1": "103",
                "R2": "103",
                "R3": "220",
                "R4": "220",
                "R5": "512",
                "R6": "512",
                "R7": "473",
                "R8": "103",
                "R9": "472",
                "R10": "472",
                "R12": "272",
                "R13": "272",
                "R14": "272",
                "R15": "473",
                "R16": "103",
                "R17": "181",
                "R18": "472",
                "R19": "472",
                "R20": "103",
                "R21": "101",
            }[ref]
            label(p, (0, 0, h + 0.059), mark, 0.443, logo, mono)
        return
    if name == "SPM3015":
        for s in [-1, 1]:
            box(p, "Terminal", (s * 1.24, 0, 0.26), (0.95, 1.77, 0.5), solder, 0.05)
        box(p, "Shielded inductor", (0, 0, 0.81), (3.2, 3, 1.48), graphite, 0.19)
        label(p, (0, 0, 1.554), "2R2", 1.1, logo, mono)
        return
    w, d, h = {
        "VSSOP10": (3, 3, 0.95),
        "DRC10": (3, 3, 0.95),
        "DCU8": (2, 2.3, 0.85),
        "LGA14": (3, 2.5, 0.83),
        "SOT23": (1.36, 2.94, 1.08),
        "SOT23_5": (1.6, 2.93, 1.07),
    }[name]
    for k, x, y, sx, sy in pads:
        s = 1 if x > 0 else -1
        if name.startswith("SOT") or name in ("VSSOP10", "DCU8"):
            box(p, "Gull wing", (x, y, 0.13), (sx * 0.79, sy * 0.8, 0.197), solder, 0.059)
            box(
                p,
                "Leg",
                (s * (w / 2 + 0.235), y, 0.325),
                (0.164, sy * 0.78, 0.47),
                steel,
                0.057,
                (0, -s * 18, 0),
            )
            box(p, "Leadframe", (s * w / 2, y, 0.496), (0.52, sy * 0.77, 0.17), steel, 0.045)
        else:
            box(p, "Lands", (x, y, 0.058), (sx * 0.97, sy * 0.95, 0.12), solder, 0.032)
    box(p, name, (0, 0, h * 0.5 + 0.105), (w, d, h), epoxy, 0.083)
    cyl(p, "Pin one", (-w / 2 + 0.294, d / 2 - 0.327, h + 0.107), 0.13, 0.009, graphite, 0, n=24)
    code = {
        "VSSOP10": "2605L",
        "DRC10": "63001",
        "DCU8": "C74",
        "LGA14": "6DSOX",
        "SOT23": "2K",
        "SOT23_5": "3V3" if ref == "U2" else "C17",
    }[name]
    label(p, (0, 0.165, h + 0.11), code, 0.51, logo, mono)
    label(p, (0, -0.37, h + 0.11), ref, 0.38, logo, mono)


def board(parent, role, mode="populated", height=0):
    a = group("PCB • " + role, parent, (0, 0, height))
    detail = mode in ["populated", "bare"]
    fr = stl(a, role + "-substrate", teal if detail else maskblack)
    fr.data.materials.append(amber)
    for poly in fr.data.polygons:
        if abs(poly.normal.z) < 0.1:
            poly.material_index = 1
    for side in ["0", "1"]:
        stl(a, role + side + "-traces", masked if detail else copper)
        stl(a, role + side + "-pads", gold)
    if detail:
        stl(a, role + "-silk", bone)
    if mode == "populated":
        for ref, part in json.loads((mesh / (role + ".json")).read_text()).items():
            if role == "rx" and ref in {"R11","D3"}:
                continue
            name = part["name"]
            if name.startswith(("NPTH", "PTH", "Probe")):
                continue
            p = group(ref + " • " + name, a, (part["x"], part["y"], 0), (0, 0, part["a"]))
            if ref == "U1":
                module(p)
            elif ref == "J1":
                usb(p, 0, 0)
            elif name == "B3U":
                tactile(p)
            else:
                small(p, name, ref, part["pads"])
    return a


def pcb_pair():
    board(assembly("tx", -32, -3, 1.6, -14), "tx")
    board(assembly("rx", 28, 3, 1.6, -14), "rx")
    studio(176, 1.24, (71, -176, 350), (-2, -1, 0))


def routing():
    for i, role in enumerate(["tx", "rx"]):
        for j in range(2):
            x = [-82, -38, 17, 79][i * 2 + j]
            p = assembly(role, x, 0, 1.61 if not j else 0.02, 0, 180 if j else 0)
            board(p, role, "copper")
    studio(230, 1.82, (0, -72, 545), (0, 0, 0), True, ortho=True)


def chip():
    board(assembly("tx", 0, 0, 1.65, -22), "tx")
    studio(65, 1.58, (55, -124, 114), (-9.8, -20.2, 2.15), True)


def closeup():
    board(assembly("tx", 0, 0, 1.65, -29), "tx", "copper")
    studio(42, 1.62, (13, -107, 86), (-7, -22, 1.58), True)
