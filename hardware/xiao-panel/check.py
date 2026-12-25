from pathlib import Path
import subprocess
import trimesh as tm
import numpy as np

meshes = {}
for name in ("panel16", "panel24", "tray", "sma", "coupon"):
    output = Path("print") / (name + ".stl")
    subprocess.run(
        [
            "openscad",
            "--backend=Manifold",
            "--hardwarnings",
            "--export-format",
            "binstl",
            "-D",
            f'part="{name}"',
            "-o",
            output,
            "panel.scad",
        ],
        check=True,
        capture_output=True,
    )
    m = tm.load_mesh(output)
    assert m.is_volume and len(m.split()) == 1
    meshes[name] = m
    print(name, m.extents.round(2), round(m.volume / 1000, 2), "cm3")


def cylinder(x, y, z, d, h):
    return tm.creation.cylinder(radius=d / 2, height=h, sections=72).apply_translation(
        [x, y, z]
    )


for f, diam in [("panel16", 16), ("panel24", 24)]:
    for back in ("tray", "sma"):
        lid = (
            meshes[f]
            .copy()
            .apply_transform(np.diag([1, 1, -1, 1]))
            .apply_translation([0, 0, 35])
        )
        parts = [
            meshes[back],
            lid,
            tm.creation.box([21, 23, 20]).apply_translation([22, 112, 14]),
        ]
        for y, d in [(24, 16), (53, diam), (82, 16)]:
            # 2 mm of panel, 28 mm below. Include nut and upper flange gauges.
            parts.extend(
                [
                    cylinder(22, y, 20, d, 30),
                    cylinder(22, y, 37, 28 if d == 24 else 18.2, 4),
                ]
            )
            ring = tm.creation.annulus(
                r_min=d / 2 + 0.1, r_max=17 if d == 24 else 10.9, height=8, sections=80
            )
            parts.append(ring.apply_translation([22, y, 29]))
        if back == "sma":
            for x in [12.5, 31.5]:
                for cy, d, length in [(1, 6.35, 2), (4, 10.7, 4), (13, 4, 14)]:
                    parts.append(
                        cylinder(0, 0, 0, d, length)
                        .apply_transform(
                            tm.transformations.rotation_matrix(np.pi / 2, [1, 0, 0])
                        )
                        .apply_translation([x, cy, 10])
                    )
        for i, m in enumerate(parts):
            for j, n in enumerate(parts[:i]):
                assert abs(m.intersection(n, engine="manifold").volume) < 0.001, (
                    f,
                    back,
                    i,
                    j,
                )
        print(f, back, "nominal envelopes clear")
