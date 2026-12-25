"""Collect the minimal tree needed to build both XIAO targets on their own."""

from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[2]
out = root / "artifacts" / "xiao-panel"
out.mkdir(exist_ok=True, parents=True)
p = root / "hardware" / "xiao-panel"
files = [
    p / n
    for n in [
        "README.md",
        "wiring.png",
        "wiring.svg",
        "platformio.ini",
        "panel.scad",
        "check.py",
        "bundle.py",
    ]
]
for folder in ["src", "tests", "print"]:
    files += [f for f in (p / folder).iterdir() if f.suffix in [".cpp", ".h", ".stl"]]
files += [
    root / "firmware" / "include" / ("radio_" + n + ".h")
    for n in ["pairing", "broadcast", "protocol", "counters"]
]
files += [
    root / "firmware" / "src" / ("radio_" + n + ".cpp") for n in ["pairing", "protocol"]
]
files += [p.parent / "series-a" / n for n in ["TX-ANTENNAS.md", "AUSTRALIA.md"]]
for name, group in [
    ("Clikka-XIAO-build", files),
    ("Clikka-XIAO-print", sorted((p / "print").glob("*.stl"))),
]:
    target = out / (name + ".zip")
    with ZipFile(target, "w", ZIP_DEFLATED) as z:
        for f in group:
            z.write(f, f.relative_to(root) if group == files else f.name)
    with ZipFile(target) as z:
        assert z.testzip() is None
        print(target, len(z.namelist()))
