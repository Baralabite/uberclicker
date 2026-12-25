"""Render the shells and test their mounting geometry with trimesh."""

import json
import subprocess
from pathlib import Path

import numpy as np
import trimesh as tm

root = Path(__file__).resolve().parent
out = root / "print"
out.mkdir(exist_ok=True)


sample = root / "optics-review"
sample.mkdir(exist_ok=True)


def render(model, part, optical=False):
    path = out / f"{model}-{part}.stl"
    if optical and part in ("laser", "rear"):
        path = sample / ("tx-laser.stl" if part == "laser" else "tx-rear-aperture.stl")
    subprocess.run(
        [
            "openscad",
            "--backend=Manifold",
            "--hardwarnings",
            "--export-format",
            "binstl",
            "-D",
            f'model="{model}"',
            "-D",
            f'part="{part}"',
            "-D",
            "optics=true" if optical else "optics=false",
            "-o",
            str(path),
            str(root / "clikka.scad"),
        ],
        check=True,
        capture_output=True,
    )
    return tm.load_mesh(path)


def check_latch(meshes):
    """Sample a prescribed release path. Kinematics only, no force or fatigue model."""
    door = meshes["door"]
    rear = meshes["rear"]

    def contact(a, b):
        return abs(
            float(a.intersection(b, engine="manifold", check_volume=False).volume)
        )

    def posed(stroke, angle, slide=0, lift=0):
        m = door.copy()
        x, y, z = m.vertices.T
        # Prescribed bending of leaf, with the wider thumb pad translating as a unit.
        leaf = (x > 5.95) & (x < 29.8) & (y > 96.3)
        u = np.clip((x[leaf] - 6) / 15.7, 0, 1)
        m.vertices[leaf, 1] -= stroke * u * u * (3 - u * 2)
        m.apply_transform(
            tm.transformations.rotation_matrix(
                -np.radians(angle), [1, 0, 0], [18, 35.5, -17.4]
            )
        )
        m.apply_translation([0, slide, -lift])
        return m

    locked = contact(posed(0, 1), rear)
    assert locked > 0.1, "Catch must block a straight lift at the USB end"
    steps = [(s, 0) for s in np.linspace(0, 1.3, 6)]
    steps += [(1.3, a) for a in np.arange(0.25, 5.51, 0.25)]
    steps += [(s, 5.5) for s in np.linspace(1.3, 0, 5)]
    steps += [(0, 5.5, s) for s in np.arange(0.25, 3.51, 0.25)]
    steps += [(0, 5.5, 3.5, v) for v in np.arange(0.25, 5.01, 0.25)]
    for step in steps:
        m = posed(*step)
        assert m.is_volume
        for part in ["rear", "holder", "board"]:
            q = contact(m, meshes[part])
            assert q < 0.001, (part, step, q)
    return {
        "stroke_mm": 1.3,
        "swing_deg": 5.5,
        "unhook_mm": 3.5,
        "poses": len(steps),
        "unreleased_interference_mm3_at_1deg": round(locked, 4),
        "scope": "Prescribed path only. Measure release force, tolerances and fatigue on printed samples.",
    }


def assemble(model, optical=False):
    tx = model == "tx"
    w, l, t, z = (36, 106, 6.5, 19) if tx else (54, 84, 10.5, 16)
    caps = (
        {
            "next": (18, 39, 3.65),
            "back": (18, 58, 3),
            ("laser" if optical else "motion"): (18, 19, 2.25),
        }
        if tx
        else {"next": (46, 44, 3.65), "back": (7, 44, 3)}
    )
    meshes = {}
    report = {}
    for p in ["front", "rear", *caps] + (["door"] if tx else []):
        m = render(model, p, optical)
        count = len(m.split(only_watertight=False))
        report[p] = {
            "solids": count,
            "closed": bool(m.is_volume),
            "bounds_mm": m.extents.round(2).tolist(),
        }
        if p in caps or p == "front":
            x, y, h = caps.get(p, (0, 0, 2.95 if tx else 2))
            m.apply_transform(np.diag([1, 1, -1, 1]))
            m.apply_translation([x, y, t + h])
        else:
            m.apply_transform(np.diag([1, -1, 1, 1]))
            m.apply_translation([0, 0, -z])
        meshes[p] = m

    def add(name, center, dims):
        meshes[name] = tm.creation.box(dims).apply_translation(center)

    add("board", (w / 2, l / 2, -0.8), (w, l, 1.6))
    add("module", (w / 2 - 4.77, l - 28, 1.65), (21.6, 16.5, 3.3))
    # USB4105 body, 8.94 x 3.31 by 7.35. Enlarge the overhanging
    # rounded nose by 0.25 on each side for an alignment allowance.
    nose = tm.util.concatenate(
        [
            tm.creation.cylinder(1.905, 0.99, sections=64)
            .apply_transform(tm.transformations.rotation_matrix(np.pi / 2, [1, 0, 0]))
            .apply_translation([w / 2 + side * 2.815, l + 0.505, 1.655])
            for side in [-1, 1]
        ]
    ).convex_hull
    meshes["USB nose with 0.25 mm allowance"] = nose
    add("USB body inside board edge", (w / 2, l - 3.175, 1.655), (8.94, 6.35, 3.31))
    add("USB cable overmould gauge", (w / 2, l + 6.5, 1.655), (14, 10, 8))
    add("USB exposed plug gauge", (w / 2, l + 1.25, 1.655), (8.3, 0.5, 2.56))
    if tx:
        add("D3 including solder allowance", (11, 10, 0.6), (1.8, 1, 1.2))
        pipe = render("tx", "lightpipe")
        assert (
            pipe.is_volume
            and len(pipe.split()) == 1
            and np.allclose(pipe.extents, [2, 2, 7])
        )
        meshes["light pipe"] = pipe.apply_translation([11, 10, 1.5])
        report["lightpipe"] = {
            "solids": 1,
            "closed": True,
            "bounds_mm": pipe.extents.tolist(),
        }
        add("holder", (18, 67, -10.52), (25, 52, 13))
        # A 5 mm gauge must be blocked by the solid nose and clear the optical shell.
        gauge = (
            tm.creation.cylinder(2.5, 13, sections=64)
            .apply_transform(tm.transformations.rotation_matrix(np.pi / 2, [1, 0, 0]))
            .apply_translation([18, -7, -8.95])
        )
        wall = meshes["rear"].intersection(gauge, engine="manifold").volume
        assert wall < 0.001 if optical else wall > 30
        if optical:
            meshes["laser barrel"] = (
                tm.creation.cylinder(4.5, 20, sections=64)
                .apply_transform(
                    tm.transformations.rotation_matrix(np.pi / 2, [1, 0, 0])
                )
                .apply_translation([18, 9, -8.95])
            )
        meshes["LRA"] = tm.creation.cylinder(5, 4, sections=64).apply_translation(
            [6.6, 25, 4.45]
        )
    else:
        add("oled", (27, 20, 7.25), (35.6, 33, 6.2))
        for x in (11.75, 42.25):
            for y in (6, 34):
                add(f"OLED fixing {x}/{y}", (x, y, -2.6), (4.4, 4.4, 2))
    # Adjacent axial cylinders share end planes. Allow additional diameter
    # for nut/washer and spanner access, plus a ferrule behind each shoulder.
    axes = (7.8, 28.2) if tx else (12, 42)
    face, az = (-12, -9.5) if tx else (-4, -7.8)
    for band, ax in zip(("2.4 GHz", "915 MHz"), axes):
        end = 9.5 if tx else 7
        sections = [
            ("SMA bore", 6.35, 0, 2),
            ("SMA shoulder", 10.7, 2, end),
            ("stub and nut", 11, -23, 0),
            ("crimp tail", 4, end, 24),
        ]
        for name, diam, start, stop in sections:
            meshes[band + " " + name] = (
                tm.creation.cylinder(diam / 2, stop - start, sections=64)
                .apply_transform(
                    tm.transformations.rotation_matrix(np.pi / 2, [1, 0, 0])
                )
                .apply_translation([ax, face + (start + stop) / 2, az])
            )
    for k, (x, y, _) in caps.items():
        add(k + " switch", (x, y, 0.8), (3, 2.5, 1.6))
    collisions = {}
    for i, (a, m) in enumerate(meshes.items()):
        for b, n in list(meshes.items())[:i]:
            if np.all(m.bounds[1] > n.bounds[0]) and np.all(n.bounds[1] > m.bounds[0]):
                q = m.intersection(n, engine="manifold", check_volume=False).volume
                if q > 0.001:
                    collisions[a + " / " + b] = round(float(q), 4)
    print(model, report, collisions)
    assert (
        all(p["solids"] == 1 and p["closed"] for p in report.values())
        and not collisions
    )
    result = {
        "parts": report,
        "checked_envelopes": list(meshes),
        "intersections_mm3": collisions,
    }
    # A missing hole causes a collision above. Also reject a missing wall
    # or oversized cutout where the outside washer needs its bearing face.
    for x in axes:
        washer = (
            tm.creation.annulus(r_min=3.4, r_max=5.35, height=1.9, sections=96)
            .apply_transform(tm.transformations.rotation_matrix(np.pi / 2, [1, 0, 0]))
            .apply_translation([x, face + 1, az])
        )
        assert washer.difference(meshes["rear"], engine="manifold").volume < 0.001
    result["sma"] = {
        "x_mm": list(axes),
        "pitch_mm": round(axes[1] - axes[0], 1),
        "washer_land_check": True,
    }
    if tx:
        result["door_release"] = check_latch(meshes)
    return result


result = {model: assemble(model) for model in ["tx", "rx"]}
result["tx_optical"] = assemble("tx", True)
(root / "checks.json").write_text(json.dumps(result, indent=2))
subprocess.run(
    [
        "openscad",
        "--backend=Manifold",
        "--render",
        "--colorscheme=Tomorrow",
        "--imgsize=1500,1344",
        "--camera=0,0,12,27,0,-19,405",
        "--projection=o",
        "-o",
        str(root / "pair.png"),
        str(root / "clikka.scad"),
    ],
    check=True,
    capture_output=True,
)
subprocess.run(
    [
        "openscad",
        "--backend=Manifold",
        "--render",
        "--colorscheme=Tomorrow",
        "-D",
        'part="options"',
        "--imgsize=1440,580",
        "--camera=0,-18,-9,66,0,177,147",
        "--projection=o",
        "-o",
        str(root / "noses.png"),
        str(root / "clikka.scad"),
    ],
    check=True,
    capture_output=True,
)
