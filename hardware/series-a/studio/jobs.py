exec((base / "studio/parts.py").read_text())


def open_tx():
    p = assembly("tx")
    lower(p, "tx", True)
    board(p, "tx", height=26)
    upper(p, "tx", lift=63)
    caps(p, "tx", True, lift=79)
    studio(178, 1.075, (329, -167, 251), (0, 4, 34), True, -19.1, True)


def open_rx():
    p = assembly("rx")
    lower(p, "rx")
    board(p, "rx", height=26)
    oled(p, 40)
    box(p, "Display module", (27, -20, 45.1), (35.6, 33, 1.6), epoxy, 0.65)
    box(p, "Display backing", (27, -20, 7.7 + 40), (34, 22, 3.62), steel, 0.31)
    for x in [11.75, 42.25]:
        for y in [-6, -34]:
            cyl(p, "Fixing land", (x, y, 45.93), 1.92, 0.12, gold)
            cyl(p, "Socket", (x, y, 46), 1.12, 0.14, rubber)
            cyl(p, "Insulating spacer", (x, y, 28.1), 2.01, 4.1, black)
    display_lead(p)
    upper(p, "rx", lift=100)
    caps(p, "rx", lift=115)
    studio(186, 1.0, (305, -200, 249), (0, 0, 52), True, -16.1, True)


def display_lead(p):
    # Right-hand QT socket on the underside of the OLED breakout. The
    # exploded view exaggerates vertical separation to expose both ends.
    box(p, "STEMMA QT socket", (42.25, -20, 42.76), (5, 6.2, 3), rubber, 0.2)
    box(p, "JST SH plug", (46.05, -20, 42.77), (3.8, 5.5, 2.38), bone, 0.23)
    colours = [rubber, mat("Red +3V3", "f22924"), mat("Blue SDA", "178bff"), mat("Yellow SCL", "ffe224")]
    for i, m in enumerate(colours):
        y = -18.5 - i
        j = -12 - i * 2.54
        wire(
            p,
            ["GND", "3V3", "SDA", "SCL"][i],
            [
                (47.5, y, 42.77),
                (51.7 - i * 0.45, y, 42.2),
                (54.2 - i * 0.8, y + 1.7 - 0.35 * i, 36.9),
                (51 - i * 0.45, j, 31.3),
                (47, j, 28.55),
                (47, j, 26.1),
            ],
            m,
            0.39,
        )
        cyl(p, "J2 solder joint", (47, j, 26.29), 0.85, 0.55, solder, 0.08, r2=0.5)
        cyl(p, "J2 wire tail", (47, j, 25.18), 0.24, 1.72, solder)


def variants():
    for i in [-1, 1]:
        device(assembly("tx", 28 * i, 0, 19, 0), "tx", i == -1)
    studio(126, 1.91, (41, 223, 124), (0, 60, 18), True)


def planes(role):
    pitch = 43 if role == "tx" else 62
    for i, layer in enumerate(["0-all", "0-inner", "1-inner", "1-all"]):
        p = assembly(role, (i - 1.5) * pitch, 0, 1.62, 0)
        stl(p, role + "-substrate", maskblack)
        stl(p, role + layer, copper if i in [0, 3] else brass)
    studio(pitch * 4.25, 1.44 if role == "tx" else 2.42, (0, -144, 459), (0, 0, 0), True, ortho=True)


def cells():
    p = assembly("tx", -20, 0, 10.2, -16, 180)
    upper(p, "tx")
    caps(p, "tx")
    lower(p, "tx", False, 0, False)
    board(p, "tx")
    for x in (3, 33):
        for y in (-3, -103):
            cyl(p, "Screw", (x, y, -13.2), 1.87, 1.2, graphite, 0.25)
            for rot in [18, 108]:
                box(p, "Recess", (x, y, -13.8), (0.42, 2.4, 0.05), black, 0.02, (0, 0, rot))
    a = group("2 AAA holder", p, (18, -67, -10.85), (0, 180, 0))
    box(a, "Cradle", (0, 0, -5.5), (25, 52, 1.35), rubber, 0.3)
    for sign in [-1, 1]:
        box(a, "Raised edge", (sign * 11.89, 0, -1.2), (1.2, 52, 8.8), rubber, 0.38)
        box(a, "End", (0, 24.92 * sign, 0), (25, 2.16, 12.3), rubber, 0.6)
        c = group("AAA", a, (5.97 * sign, 0, 0.46), (0, 0, 90 * sign))
        for x, r, h, m in [
            (0, 5.19, 42.4, graphite),
            (13.95, 5.215, 7.8, bright),
            (18.35, 5.219, 0.36, bone),
            (19.88, 5.16, 2.25, rubber),
            (21.15, 4.42, 0.25, steel),
            (21.87, 1.88, 1.45, steel),
            (-21.2, 4.46, 0.46, steel),
        ]:
            cyl(c, "Battery wrap", (x, 0, 0), r, h, m, 0.08, (0, 90, 0), n=90)
        label(c, (14, 0, 5.24), "+", 4.35, black)
        label(c, (-16.9, 0, 5.21), "−", 3.7, bone)
        label(c, (-3.5, 0, 5.218), "AAA   /   NiMH", 2.25, bone, mono)
        for j in range(4):
            cyl(c, "Spring", (-21.68 - 0.59 * j, 0, 0), 2.3 + 0.23 * j, 0.33, steel, 0.14, (0, 90, 0))
        cyl(c, "Terminal", (23.23, 0, 0), 2.75, 1.36, steel, 0.12, (0, 90, 0))
    d = assembly("tx", 32, -3, -14.34, -16, 180)
    stl(d, "tx-case-door", graphite, b=0.09, smooth=True)
    studio(195, 1.31, (114, -192, 380), (-7, 0, 14), False)


def port_detail():
    p = assembly("tx", 0, 0, 19, 0)
    device(p, "tx")
    studio(57, 1.72, (29, -159, 54), (0, -54, 20), False)
    light("Socket fill", (-24, -142, 29), 40, 50, 2, (1, 0.98, 0.94), (0, -54, 20))


def release_tab():
    p = assembly("tx", 0, 0, 10.2, 7, 180)
    device(p, "tx")
    studio(58, 1.55, (-39, -112, 156), (3, -39, 25), True)


def controls():
    device(assembly("tx", 0, 0, 19, -33), "tx", True)
    studio(69, 1.6, (128, -76, 132), (9, 15, 28), True)


images = {
    "01-pair": hero,
    "02-boards": pcb_pair,
    "03-routing": routing,
    "04-radio": chip,
    "05-copper": closeup,
    "06-clicker": open_tx,
    "07-receiver": open_rx,
    "08-options": variants,
    "09-layers": lambda: planes("tx"),
    "10-layers": lambda: planes("rx"),
    "11-cells": cells,
    "12-controls": controls,
    "13-latch": release_tab,
    "14-port": port_detail,
}
for name in args:
    if name in images:
        shot(name)
