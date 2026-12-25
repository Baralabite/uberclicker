"""Bundle only the review and assembly inputs. Never include local build caches."""

import csv
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

out = Path("../../artifacts/series-a")
out.mkdir(parents=True, exist_ok=True)
rfq = [Path("RFQ.md"), Path("TX-ANTENNAS.md")]
for role, qty in [("tx", 53), ("rx", 20)]:
    folder = Path(role)
    assert "0 DRC violations" in (folder / "drc.txt").read_text()
    assert "0 Footprint errors" in (folder / "drc.txt").read_text()
    assert "0 unconnected pads" in (folder / "drc.txt").read_text()
    assert "Errors 0  Warnings 0" in (folder / "erc.txt").read_text()
    with (folder / "assembly-bom.csv").open() as f:
        rows = list(csv.DictReader(f))
    refs = [ref for row in rows for ref in row["Designator"].split(",")]
    assert all(
        len(row["Designator"].split(",")) == int(row["Quantity"]) for row in rows
    )
    assert len(set(refs)) == len(refs) == qty
    with (folder / "placement.csv").open() as f:
        assert sorted(refs) == sorted(row["Designator"] for row in csv.DictReader(f))
    if role == "rx":
        assert {"R11", "D3"}.isdisjoint(refs)
        assert (folder / "assembly.svg").read_text().count(">DNP</text>") == 2
    if role == "tx":
        assert len({row["MPN"] for row in rows}) == len(rows) == 26
        assert all(row["Manufacturer"] for row in rows)
    with ZipFile(folder / f"{role}-gerbers-REVIEW.zip") as inner:
        assert inner.testzip() is None and len(inner.namelist()) == 12
    rfq.extend(
        folder / n
        for n in [
            f"{role}-gerbers-REVIEW.zip",
            "assembly.svg",
            "assembly-bom.csv",
            "placement.csv",
            "schematic.pdf",
            "erc.txt",
            "drc.txt",
        ]
    )
casefiles = list(Path("case").rglob("*.stl"))
assert len(casefiles) == 13
for model in json.loads(Path("case/checks.json").read_text()).values():
    assert model["sma"]["washer_land_check"] and len(model["sma"]["x_mm"]) == 2
    assert not model["intersections_mm3"]
    assert all(p["closed"] and p["solids"] == 1 for p in model["parts"].values())
full = [
    p
    for p in Path(".").rglob("*")
    if p.is_file()
    and p.parts[0]
    not in {"renders", "studio"}  # Distributed separately from fabrication files.
    and not p.name.endswith(".kicad_prl")
    and not any(s.startswith(".") or s == "__pycache__" for s in p.parts)
]
tx_parts = sorted(Path("case/print").glob("tx-*.stl"))
assert len(tx_parts) == 7
tx_quote = (
    [Path("TX-QUOTE.md"), Path("SUBSTITUTIONS.md"), Path("TX-ANTENNAS.md")]
    + [f for f in rfq if f.parts[0] == "tx"]
    + tx_parts
)
for name, files in [
    ("Clikka-A2-TX-quote-4300", tx_quote),
    (
        "Clikka-A2-TX-print",
        tx_parts
        + [
            Path("TX-ANTENNAS.md"),
            Path("MECHANICAL.md"),
            Path("renders/08-options.png"),
            Path("renders/13-latch.png"),
            Path("renders/14-port.png"),
        ],
    ),
    ("Clikka-A2-review", full),
    ("Clikka-A2-RFQ", rfq),
    (
        "Clikka-A2-print",
        casefiles
        + [
            Path("TX-ANTENNAS.md"),
            Path("MECHANICAL.md"),
            Path("case/noses.png"),
            Path("case/pair.png"),
        ],
    ),
]:
    path = out / (name + ".zip")
    with ZipFile(path, "w", ZIP_DEFLATED) as z:
        for f in sorted(files):
            z.write(f, str(f))
    with ZipFile(path) as z:
        assert z.testzip() is None
        print(path, len(z.namelist()), path.stat().st_size)
