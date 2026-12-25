"""Single-sheet labelled pin schematics from the layout connectivity table."""

from pathlib import Path

from layout import uid, xy
from pin_names import PINS


def sheet(role, parts):
    tx = role == "tx"
    root = Path(role)
    sheetid = uid(role)
    header = f'''(kicad_sch (version 20231120)(generator "clikka")(uuid {sheetid})(paper "{"A2" if tx else "A3"}")
(title_block(title "Clikka {role.upper()}  /  AU 915")(rev "A1")(comment 1 "Engineering sample   |   NOT RELEASED"))'''
    syms = []
    objects = []

    def note(x, y, s, size=1.6):
        objects.append(
            f'(text "{s}"(exclude_from_sim no)(at {xy(x, y)} 0)(effects(font(size {size} {size}))(justify left))(uuid {uid(role + s)}))'
        )

    def place(r, x, y):
        x, y = [round(v / 1.27) * 1.27 for v in (x, y)]
        val, mpn, pkg, _, _, _, _, pins = parts[r]
        names = PINS.get(pkg, "").split()
        if r == "U5":
            names = PINS["Schmitt"].split()
        if r == "Q2":
            names = ["B", "E", "C"]
        sid = uid(role + r)
        lib = "Clikka:" + role + "_" + r
        rows = (len(pins) + 1) // 2
        d = (rows - 1) * 1.27
        hh = d + 2.54
        geom = f"(rectangle(start -13.97 {hh})(end 13.97 {-hh})(stroke(width .254)(type default))(fill(type background)))"
        symbols = []
        for j, (pin, n) in enumerate(pins.items()):
            right = j >= rows
            sx = 19.05 if right else -19.05
            sy = d - (j % rows) * 2.54
            name = names[j] if names else "~"
            e = "(effects(font(size 1 1)))"
            kind = {
                "CHIP_PU": "input",
                "IO19_DM": "bidirectional",
                "IO20_DP": "bidirectional",
                "VCC": "power_in",
                "VOUT": "power_out",
                "VDD": "power_in",
                "VIN": "power_in",
                "VINA": "power_in",
                "OUT+": "output",
                "OUT-": "output",
                "SDA": "bidirectional",
                "SCL": "input",
                "REG": "output",
                "TXD0": "output",
                "RXD0": "input",
                "GND": "passive",
                "IO38": "bidirectional",
                "IO39": "output",
                "IO40": "input",
                "IO41": "input",
                "IO42": "output",
                "IO48": "input",
            }.get(name, "passive")
            if r == "J2" and pin == "2" and tx:
                kind = "power_out"
            # Switched supply after its series current limiting resistor.
            if r == "R17" and pin == "2":
                kind = "power_out"
            # Model the VINA filter as a pass-through. ERC must see VIN driving the input.
            if r == "R21":
                kind = "power_out" if pin == "1" else "power_in"
            if r == "U5" and pin == "4":
                kind = "output"
            if r == "U6" and pin in ("3", "5"):
                kind = "output"
            if r == "U4" and pin == "4":
                kind = "output"
            if r == "F1" and pin == "1":
                kind = "power_out"
            if r == "Q1" and pin == "2":
                kind = "power_out"
            if r == "J1" and pin == "A4":
                kind = "power_out"
            symbols.append(
                f'(pin {kind} line(at {xy(sx, sy)} {180 if right else 0})(length 5.08)(name "{name}"{e})(number "{pin}"{e}))'
            )
            a = xy(x + sx, y - sy)
            labelid = uid(role + r + ":" + pin)
            if n:
                objects.append(
                    f'(global_label "{n}"(shape bidirectional)(at {a} {0 if right else 180})(effects(font(size 1.08 1.08))(justify {"left" if right else "right"}))(uuid {labelid}))'
                )
            else:
                objects.append(f"(no_connect(at {a})(uuid {labelid}))")

        def fields(cx, cy):
            out = []
            for j, (k, v) in enumerate(
                [
                    ("Reference", r),
                    ("Value", val),
                    ("Footprint", "Clikka:" + pkg),
                    ("Datasheet", ""),
                    ("MPN", mpn),
                ]
            ):
                size = 1.3 if j == 0 else 1.14
                out.append(
                    f'(property "{k}" "{v}"(at {xy(cx, cy + (-hh - 1.8 if not j else hh + 1.8))} 0)(effects(font(size {size} {size})){"(hide yes)" if j > 1 else ""}))'
                )
            return "".join(out)

        syms.append(
            f'(symbol "{lib}"(pin_names(offset .75))(in_bom yes)(on_board yes){fields(0, 0)}(symbol "{role}_{r}_0_1"{geom})(symbol "{role}_{r}_1_1"{"".join(symbols)}))'
        )
        objects.append(
            f'(symbol(lib_id "{lib}")(at {xy(x, y)} 0)(unit 1)(in_bom yes)(on_board yes)(uuid {sid}){fields(x, y)}(instances(project "{role}"(path "/{sheetid}"(reference "{r}")(unit 1)))))'
        )

    cols = [
        ("Radio and recovery", "U1 R1 R2 C3 TP1 TP2 TP3 C1 C2"),
        ("USB device", "J1 R3 R4 D1 D2 R5 R6 Q2 R7 R8" if tx else "J1 R3 R4 D1 D2 R5 R6"),
        ("AAA supply", "J2 F1 Q1 U2 L1 C4 C5 C6 C7 R21") if tx else ("USB supply", "U2 C4 C5"),
        ("Haptic feedback", "U3 C8 C9 J3 R9 R10") if tx else ("OLED harness", "J2"),
        ("Front panel", "SW1 SW2 R12 R13 R11 D3" + (" SW3 J4" if tx else "")),
    ]
    if tx:
        cols += [
            ("Optical interlock", "U5 U6 Q3 R14 R15 R16 C10 C11 C12"),
            ("Motion", "U4 C13 C14 R17 R18 R19 R20"),
        ]
    used = set()
    for i, (title, items) in enumerate(cols):
        x = 53 + 78 * i
        note(x - 33, 21, title, 2.1)
        y = 30
        for ref in items.split():
            assert ref not in used
            used.add(ref)
            extra = ((len(parts[ref][-1]) - 1) // 2) * 2.54
            place(ref, x, y + 6 + extra / 2)
            y += 20.32 + extra
    assert used == set(parts)
    if tx:
        note(
            260, 290, "SW3 physically feeds Q3.   GPIO47 low vetoes emission and holds the latch clear."
        )
        note(
            260, 299, "Hold across reset or veto release must not start light.   Test with a dummy load."
        )
        note(260, 308, "U4 power follows the filtered button.   SDA 15 / SCL 16, INT1 17, sense 18.")
        note(260, 317, "J4 is for a complete regulated module only.   No bare laser diode.")
    x, y = (25, 289) if tx else (249, 199)
    note(x, y, "Wio-S3   /   100020327   /   IPEX only", 1.7)
    note(x, y + 8, "GPIO 19/20 to native USB.   I2C on GPIO 38/39.")
    note(x, y + 16, "SX1262 inside U1.   DIO2 switch, DIO3 set to 3.0 V.")
    note(
        x,
        y + 27,
        "No USB charging.   Two series AAA cells."
        if tx
        else "USB bus powered.   SSD1306 via four-wire QT cable.",
    )
    note(
        x,
        y + 35,
        "J4 open until optical approval." if tx else "J2 pin 1 is ground.   Use OLED breakout pull-ups.",
    )
    (root / (role + ".kicad_sch")).write_text(
        header
        + "\n(lib_symbols\n"
        + "\n".join(syms)
        + ")\n"
        + "\n".join(objects)
        + '\n(sheet_instances(path "/"(page "1"))))'
    )
    Path("Clikka_" + role + ".kicad_sym").write_text(
        '(kicad_symbol_lib(version 20231120)(generator "clikka")\n'
        + "\n".join(syms).replace("Clikka:", "").replace('"Footprint" "', '"Footprint" "Clikka:')
        + ")"
    )
    (root / "sym-lib-table").write_text(
        '(sym_lib_table\n (version 7)\n (lib (name "Clikka")(type "KiCad")(uri "${KIPRJMOD}/../Clikka_'
        + role
        + '.kicad_sym")(options "")(descr "Rev A")))'
    )


if __name__ == "__main__":
    from layout import make_board

    for role in ["tx", "rx"]:
        sheet(role, make_board(role))
