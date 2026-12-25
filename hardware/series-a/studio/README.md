# Clikka A2 assembly studio

Open [the gallery](../renders/index.html) locally. Click the image to zoom at the pointer. Use the arrow keys to move between views, Z for zoom and Escape to fit. For the standalone download, extract the entire archive before opening index.html. The separate Blender archive contains one self-contained scene per view, with the lettering converted to meshes.

## What the images show

The enclosures use the A2 print meshes in their assembled orientation. The clicker in the paired view has the standard closed nose. The exploded clicker and control detail show the optional optical housing for review only. The OLED lead shows the connection topology with exaggerated spacing. Blue marks identify the 2.4 GHz stubs. The receiver omits R11 and D3. Coax, other wiring, some fasteners, the haptic actuator and internal retention details are omitted. The exploded distances are arbitrary. The finishes, display content, component bodies and markings are visual approximations. These scenes cannot verify fit, performance or compliance.

The carrier boards use their KiCad pad positions, tracks, vias, drill cutouts and filled zones. The masks, copper relief and metal colours are illustrative. The radio module has a modelled exterior only. In 03-routing, the reverse faces are flipped as if viewed from the back. In 09-layers and 10-layers, all four layers face the same direction to align vias from left to right. The order is F.Cu, In1.Cu (ground), In2.Cu (3.3 V), B.Cu.

## Rebuild on macOS

Run from hardware/series-a. The scripts target these two KiCad 10 layouts, the corresponding Gerber review archives, the existing print STLs and OpenSCAD with Manifold support. The renderer uses Blender 5.0.1 Cycles, Arial Bold and Menlo. Blender uses Metal when available. Set CLIKKA_OUT to a different directory to preserve the gallery images.

```sh
python3.12 -m venv /tmp/clikka-studio
source /tmp/clikka-studio/bin/activate
python -m pip install trimesh==5.2.6 shapely==2.2.0 mapbox-earcut==2.1.0 sexpdata==1.0.2 numpy==2.5.5
python studio/geometry.py
export PATH="/Applications/Blender.app/Contents/MacOS:$PATH"
export WIDTH=3600
SAMPLES=24 blender -b --factory-startup --python-exit-code 1 -P studio/render.py -- 01-pair
SAMPLES=24 blender -b --factory-startup --python-exit-code 1 -P studio/render.py -- \
  02-boards 03-routing 04-radio 05-copper 06-clicker 07-receiver \
  08-options 09-layers 10-layers 11-cells 12-controls 13-latch 14-port
for f in renders/*.png; do
  sips -s format jpeg -s formatOptions 83 -Z 240 "$f" --out "renders/thumbs/$(basename "$f" .png).jpg"
done
```

Append `draft` for 960 px previews. To save an editable model with camera and lights, run one image name per Blender invocation with `save scene-only` after the name. The geometry step checks the two outer copper layers against their Gerber pad and via flashes and straight track strokes. These checks do not replace electrical or fabrication review. Use the engineering package for manufacturing.
