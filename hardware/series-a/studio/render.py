"""Reproducible Cycles product studio. Run geometry.py before opening Blender."""

from pathlib import Path
import bpy, os, sys, json, random
from mathutils import Vector
from math import radians as rad, pi, sin, cos

base = Path(__file__).resolve().parents[1]
mesh = base / "studio" / "mesh"
args = sys.argv[sys.argv.index("--") + 1 :]
draft = "draft" in args
out = Path(os.getenv("CLIKKA_OUT", base / "renders"))
out.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = "CYCLES"
sc.cycles.samples = 8 if draft else int(os.getenv("SAMPLES", 40))
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 6
sc.cycles.diffuse_bounces = 3
sc.cycles.glossy_bounces = 4
sc.cycles.sample_clamp_indirect = 6
sc.cycles.adaptive_threshold = 0.04 if draft else 0.018
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"
sc.render.image_settings.color_depth = "8"
sc.render.image_settings.compression = 20
sc.view_settings.view_transform = "AgX"
sc.view_settings.look = "AgX - Medium High Contrast"
sc.view_settings.exposure = 0.57
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.refresh_devices()
    for d in prefs.devices:
        d.use = d.type == "METAL"
    if any(d.use for d in prefs.devices):
        sc.cycles.device = "GPU"
except Exception as e:
    print(e)
sc.unit_settings.system = "METRIC"
sc.unit_settings.scale_length = 0.001
sc.world = bpy.data.worlds.new("Studio environment")
sc.world.use_nodes = True
env = sc.world.node_tree.nodes.get("Background")


def rgb(s):
    return tuple(((int(s[i : i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4 for i in [0, 2, 4]) + (1,)


def mat(name, h, metal=0, rough=0.36, grain=0, glow=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = rgb(h)
    m.use_nodes = True
    nt = m.node_tree
    bs = nt.nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value = rgb(h)
    bs.inputs["Metallic"].default_value = metal
    bs.inputs["Roughness"].default_value = rough
    if glow:
        bs.inputs["Emission Color"].default_value = rgb(h)
        bs.inputs["Emission Strength"].default_value = glow
    if grain:
        tex = nt.nodes.new("ShaderNodeTexCoord")
        tex.location = (-900, -200)
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.location = (-670, -200)
        noise.inputs["Scale"].default_value = 12
        noise.inputs["Detail"].default_value = 2
        nt.links.new(tex.outputs["Object"], noise.inputs["Vector"])
        bump = nt.nodes.new("ShaderNodeBump")
        bump.location = (-300, -150)
        bump.inputs["Strength"].default_value = grain
        bump.inputs["Distance"].default_value = 0.022
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bs.inputs["Normal"])
    return m


shell = mat("Mineral graphite • upper", "313943", 0.28, 0.34, 0.42)
grip = mat("Textured basalt • lower", "20252c", 0.13, 0.48, 0.55)
rubber = mat("Soft touch black", "16191e", 0, 0.46, 0.32)
black = mat("Light trap", "05070a", 0, 0.65)
bright = mat("Electric citron", "cefa30", 0.04, 0.32, 0.25)
bone = mat("Ceramic ink", "e9edeb", 0, 0.34)
orange = mat("Vermilion", "ff633c", 0, 0.32, 0.05, 0.28)
logo = mat("Emboss fill • warm nickel", "9fa7ab", 0.6, 0.31, 0.2)
steel = mat("Nickel", "ced5da", 0.87, 0.26, 0.09)
brass = mat("Brass", "d5a052", 0.86, 0.23, 0.095)
graphite = mat("Titanium", "4a535a", 0.78, 0.28, 0.15)
gold = mat("Immersion gold", "ffbf53", 0.78, 0.25, 0.06)
solder = mat("SAC305", "c0c8d0", 0.8, 0.31, 0.07)
glass = mat("OLED polariser", "08151b", 0.35, 0.17)
screen = mat("Icy cyan • OLED", "98edff", 0, 0.28, 0, 2)
pixelwhite = mat("White • OLED", "e2f8ff", 0, 0.34, 0, 2)
lamp = mat("Status diffuser", "c6ff4c", 0.08, 0.23, 0, 1.9)
laser = mat("Optical coating", "611728", 0.48, 0.12)
paper = mat("Porcelain sweep", "c9c9c7", 0.04, 0.57, 0.1)
smoke = mat("Night sweep", "191f29", 0.07, 0.52, 0.12)
teal = mat("Solder mask • juniper", "063630", 0.12, 0.36, 0.18)
masked = mat("Masked conductors", "196653", 0.33, 0.30, 0.12)
maskblack = mat("Solder mask • midnight", "101e26", 0.14, 0.35, 0.15)
copper = mat("Bare copper", "f29152", 0.74, 0.25, 0.095)
amber = mat("FR4 edge", "a67b41", 0.1, 0.48, 0.18)
ceramic = mat("MLCC", "ae8359", 0.1, 0.32, 0.15)
epoxy = mat("Moulded IC", "212129", 0.03, 0.45, 0.2)
alloy = mat("EMI can", "a6afb4", 0.85, 0.32, 0.3)
ctr = 0
parent = None


def create(name, data, pos=(0, 0, 0), m=None, rot=(0, 0, 0), par=None):
    ob = bpy.data.objects.new(name, data)
    sc.collection.objects.link(ob)
    ob.parent = par
    ob.location = pos
    ob.rotation_euler = tuple(rad(a) for a in rot)
    if m:
        ob.data.materials.append(m)
    return ob


def group(name, par=None, pos=(0, 0, 0), rot=(0, 0, 0)):
    g = create(name, None, pos, rot=rot, par=par)
    g.empty_display_size = 0.5
    return g


def surface(ob, b=0.1, smooth=False):
    if b:
        mod = ob.modifiers.new("Machined edge", "BEVEL")
        mod.width = b
        mod.segments = 4 if b > 0.1 else 3
        mod.limit_method = "ANGLE"
        mod.angle_limit = 0.48
        mod.harden_normals = True
    if smooth:
        ob.data.shade_smooth()
        ob.data.set_sharp_from_angle(angle=0.42)
    if b or smooth:
        mod = ob.modifiers.new("Face normals", "WEIGHTED_NORMAL")
        mod.keep_sharp = True
        mod.weight = 45
    return ob


def model(par, name, pos, m, verts, faces, bevel=0, smooth=False, rot=(0, 0, 0)):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.update()
    return surface(create(name, data, pos, m, rot, par), bevel, smooth)


def box(p, name, loc, d, m, b=0, rot=(0, 0, 0)):
    x, y, z = [a / 2 for a in d]
    vs = [(i, j, k) for k in (-z, z) for i, j in ((-x, -y), (x, -y), (x, y), (-x, y))]
    return model(
        p,
        name,
        loc,
        m,
        vs,
        [(3, 2, 1, 0), (4, 5, 6, 7)] + [(i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i) for i in range(4)],
        b,
        False,
        rot,
    )


def cyl(p, name, loc, r, h, m, b=0.025, rot=(0, 0, 0), n=48, r2=None):
    vs = [
        (rr * cos(2 * pi * i / n), rr * sin(2 * pi * i / n), k)
        for k, rr in [(-h / 2, r), (h / 2, r if r2 is None else r2)]
        for i in range(n)
    ]
    return model(
        p,
        name,
        loc,
        m,
        vs,
        [tuple(reversed(range(n))), tuple(range(n, n * 2))]
        + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)],
        b,
        n > 16,
        rot,
    )


def wire(p, name, pts, m, r):
    d = bpy.data.curves.new(name, "CURVE")
    d.dimensions = "3D"
    d.bevel_depth = r
    d.bevel_resolution = 4
    s = d.splines.new("BEZIER")
    s.bezier_points.add(len(pts) - 1)
    for a, pt in zip(s.bezier_points, pts):
        a.co = pt
        a.handle_left_type = a.handle_right_type = "AUTO"
    return create(name, d, m=m, par=p)


def stl(p, name, m, pos=(0, 0, 0), b=0, smooth=False):
    bpy.ops.wm.stl_import(filepath=str(mesh / (name + ".stl")), use_scene_unit=False)
    ob = bpy.context.object
    ob.parent = p
    ob.location = pos
    ob.data.materials.append(m)
    return surface(ob, b, smooth)


font = bpy.data.fonts.load("/System/Library/Fonts/Supplemental/Arial Bold.ttf")
mono = bpy.data.fonts.load("/System/Library/Fonts/Menlo.ttc")


def label(p, loc, word, size, m, ff=None, rot=(0, 0, 0)):
    d = bpy.data.curves.new("Legend", "FONT")
    d.body = word
    d.size = size
    d.align_x = "CENTER"
    d.align_y = "CENTER"
    d.font = ff or font
    d.resolution_u = 6
    d.extrude = 0.002
    return create(word, d, loc, m, rot, p)


def assembly(role, x=0, y=0, z=0, a=0, tilt=0):
    g = group(role.upper(), None, (x, y, z), (0, tilt, a))
    return group(role + " CAD origin", g, (-18, 53, 0) if role == "tx" else (-27, 42, 0))


def antenna(p, tx, wifi=False):
    x = (7.8 if wifi else 28.2) if tx else (12 if wifi else 42)
    a = group("2.4 GHz • SMA" if wifi else "915 MHz • SMA", p, (x, 12 if tx else 4, -9.5 if tx else -7.8), (-90, 0, 0))
    cyl(a, "Bulkhead back", (0, 0, -4), 4.7, 4, brass, 0.12, n=6)
    cyl(a, "Crimp", (0, 0, -9), 1.65, 6, brass, 0.12)

    for z, r, h, m, n in [
        (0.25, 5.36, 0.5, brass, 64),
        (1.36, 5.26, 1.82, brass, 6),
        (2.7, 3.15, 1.1, brass, 48),
        (3.2, 4.23, 0.76, graphite, 64),
        (5.73, 4.47, 4.4, rubber, 6),
        (8, 3.7, 0.65, graphite, 64),
        (8.44, 3.5, 0.36, rubber, 64),
    ]:
        cyl(a, "Connector", (0, 0, z), r, h, m, 0.08, n=n)
    if wifi:
        cyl(a, "2.4 GHz sleeve", (0, 0, 14.55), 4.3, 12.1, rubber, 0.68, n=80, r2=4.05)
        cyl(a, "Identification band", (0, 0, 10.2), 4.32, 0.84, mat("Wi-Fi blue", "69c4ed"), 0.09)
        return
    cyl(a, "Overmould", (0, 0, 14.45), 3.5, 11.8, rubber, 0.55, n=80, r2=3.34)
    for i in range(3):
        cyl(a, "Grip ring", (0, 0, 9.15 + 0.55 * i), 3.56, 0.25, rubber, 0.1, n=72)
    cyl(a, "End cap", (0, 0, 20.34), 2.52, 0.09, epoxy, 0.04)


def oled(p, z=0, raised=False):
    a = group("OLED • illustrative UI", p, (27, -20, z))
    box(a, "Glass", (0, 0, 9.95), (34.5, 23, 0.9), glass, 0.35)
    box(a, "Active area", (0, 0, 10.407), (29.6, 15.5, 0.025), glass, 0.01)
    label(a, (-7.55, 5.46, 10.43), "CLIKKA RX", 2.4, screen, mono)
    for i in range(4):
        box(a, "RSSI bar", (9 + i * 1.28, 4.42 + 0.38 * i, 10.44), (0.79, 0.8 + 0.76 * i, 0.02), screen)
    box(a, "Divider", (0, 3.22, 10.436), (26, 0.13, 0.024), screen)
    label(a, (-0.25, -0.12, 10.436), "STAGE  01", 4.9, pixelwhite, mono)
    label(a, (0, -5, 10.437), "917 MHz   -67 dBm", 2.33, screen, mono)


def caps(p, role, optics=False, lift=0):
    tx = role == "tx"
    for key, x, y, z in (
        [("laser" if optics else "motion", 18, 19, 8.75), ("next", 18, 39, 10.15), ("back", 18, 58, 9.5)]
        if tx
        else [("next", 46, 44, 14.15), ("back", 7, 44, 13.5)]
    ):
        c = group(key, p, (x, -y, lift))
        main = tx and key == "next"
        stl(c, role + "-case-" + key, bright if main else rubber, b=0.08, smooth=True)
        stl(
            c,
            role + "-" + key,
            rubber if main else orange if key == "laser" else bone,
            (0, 0, z - 0.416),
            0.018,
        )


def upper(p, role, lift=0):
    tx = role == "tx"
    a = group("Upper housing", p, (0, 0, lift))
    stl(a, role + "-case-front", shell, b=0.12, smooth=True)
    stl(a, "tx-logo", logo, (18, -85, 8.15) if tx else (27, -68, 12.15), 0.012)
    if tx:
        cyl(a, "Light pipe", (11, -10, 5), 1, 7, lamp, 0.08)


def lower(p, role, optics=False, lift=0, door=True):
    tx = role == "tx"
    a = group("Lower housing", p, (0, 0, lift))
    stl(a, role + "-case-" + ("aperture" if optics else "rear"), grip, b=0.14, smooth=True)
    antenna(a, tx)
    antenna(a, tx, True)
    if tx and door:
        stl(a, "tx-case-door", graphite, b=0.09, smooth=True)
    if tx and optics:
        cyl(a, "Optical housing", (18, -9, -8.95), 4.5, 20, brass, 0.2, (-90, 0, 0))
        cyl(a, "Blackened rim", (18, 1, -8.95), 3.72, 0.4, rubber, 0.12, (-90, 0, 0))
        cyl(a, "Collimator", (18, 1.26, -8.95), 1.85, 0.22, laser, 0.07, (-90, 0, 0))


def device(p, role, optics=False):
    upper(p, role)
    lower(p, role, optics)
    caps(p, role, optics)
    if role == "rx":
        oled(p)
    w, l = (36, 106) if role == "tx" else (54, 84)
    box(p, "Board inside", (w / 2, -l / 2, -0.8), (w, l, 1.6), teal)
    usb(p, w / 2, -l + 2.675)


def aim(ob, pt):
    ob.rotation_euler = (Vector(pt) - ob.location).to_track_quat("-Z", "Y").to_euler()


def light(name, loc, size, depth, power, temp, target):
    d = bpy.data.lights.new(name, "AREA")
    d.energy = power * 10000
    d.color = temp
    d.shape = "RECTANGLE"
    d.size = size
    d.size_y = depth
    ob = create(name, d, loc)
    aim(ob, target)


def studio(width, aspect, cam, at=(0, 0, 0), dark=False, floor=-0.1, ortho=False):
    camdata = bpy.data.cameras.new("Studio lens")
    c = create("Camera", camdata, cam)
    aim(c, at)
    sc.camera = c
    camdata.clip_end = 4000
    camdata.clip_start = 0.1
    if ortho:
        camdata.type = "ORTHO"
        camdata.ortho_scale = width
    else:
        camdata.lens = 36 * (Vector(cam) - Vector(at)).length / width
    sc.render.resolution_x = 960 if draft else int(os.getenv("WIDTH", 2880))
    sc.render.resolution_y = round(sc.render.resolution_x / aspect)
    sc.render.resolution_percentage = 100
    if floor is not None:
        box(None, "Seamless backdrop", (0, 0, floor - 3), (4000, 4000, 6), smoke if dark else paper)
    light("Raking light", (-169, 144, 67), 40, 148, 7, (0.9, 0.96, 1), at)
    env.inputs["Color"].default_value = (0.81, 0.9, 1, 1)
    env.inputs["Strength"].default_value = 0.51 if dark else 0.51
    light("Softbox • key", (-135, -60, 210), 155, 115, 12 if dark else 17, (1, 0.915, 0.81), at)
    light("Strip • edge", (32, 153, 97), 165, 30, 15 if dark else 11, (0.68, 0.83, 1), at)
    light("Tall fill", (150, -25, 97), 58, 190, 6, (0.77, 0.86, 1), at)
    light("Front bounce", (-17, -210, 46), 196, 60, 5, (1, 0.97, 0.92), at)


def shot(name):
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    images[name]()
    sc.render.filepath = str(out / (name + ".png"))
    if name in ("03-routing", "05-copper", "09-layers", "10-layers"):
        light("Overhead bounce", (0, 60, 330), 350, 170, 30, (1, 0.93, 0.82), (0, 0, 0))
    if "save" in args:
        # Bake labels, keeping the scene independent of local fonts.
        bpy.ops.object.select_all(action="DESELECT")
        legends = [o for o in sc.objects if o.type == "FONT"]
        if legends:
            for ob in legends:
                ob.select_set(True)
            bpy.context.view_layer.objects.active = legends[0]
            bpy.ops.object.convert(target="MESH")
        bpy.ops.object.select_all(action="DESELECT")
        sc.render.filepath = "//" + name + ".png"
        for screen_data in bpy.data.screens:
            for area in screen_data.areas:
                if area.type != "VIEW_3D":
                    continue
                v = area.spaces.active
                v.overlay.show_overlays = False
                v.shading.color_type = "MATERIAL"
                v.clip_start = 0.1
                v.clip_end = 5000
                v.region_3d.view_distance = 200
                v.region_3d.view_location = (0, 0, 30 if name in ("06-clicker", "07-receiver") else 0)
                v.region_3d.view_perspective = "CAMERA"
                v.region_3d.view_camera_zoom = 10
        bpy.ops.wm.save_as_mainfile(filepath=str(out / (name + ".blend")), compress=True)
    if "scene-only" not in args:
        bpy.ops.render.render(write_still=True)


def hero():
    device(assembly("tx", -36, -8, 19, -10), "tx")
    device(assembly("rx", 30, 3, 16, -10), "rx")
    studio(216, 1.29, (117, -229, 390), (-1, 4, 12))


def usb(p, x, y):
    a = group("GCT USB4105", p, (x, y, 1.655))
    vs = []
    fs = []
    for j in [-3.675, 3.675]:
        for r in [1.655, 1.395]:
            for sign in [1, -1]:
                for i in range(25):
                    t = pi * (i / 24 - 0.5) + (0 if sign == 1 else pi)
                    vs.append((sign * 2.815 + r * cos(t), j, r * sin(t)))
    for i in range(50):
        for u, v in [(0, 100), (150, 50), (50, 0), (100, 150)]:
            fs.append((i + u, (i + 1) % 50 + u, (i + 1) % 50 + v, i + v))
    model(a, "USB-C shell", (0, 0, 0), steel, vs, fs, 0.033, True)
    box(a, "Socket", (0, 1.98, 0), (8.2, 2.3, 2.6), rubber, 0.32)
    box(a, "Tongue", (0, -0.85, 0), (6.6, 4.65, 0.68), epoxy, 0.21)
    for s in [-1, 1]:
        for j in range(12):
            box(a, "Contact", ((j - 5.5) * 0.5, -1.53, s * 0.346), (0.23, 2.25, 0.025), gold, 0.01)
        for dx in [3.02, -1.08]:
            box(a, "Hold-down", (4.27 * s, dx, -1.37), (0.38, 1.2, 1.16), steel, 0.07)
        box(a, "Latch window", (2.5 * s, -1, 1.658), (0.65, 1.25, 0.015), graphite, 0.005)
    box(a, "Shell fold", (0, -0.42, 1.658), (0.035, 6.44, 0.01), graphite)


exec((base / "studio/jobs.py").read_text())
