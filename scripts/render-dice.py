r"""Render the logo, board dice or site icons with Blender 5.2.

    blender -b --factory-startup --python-exit-code 1 \
        -P scripts/render-dice.py -- src/ui/home-dice.webp
    blender -b --factory-startup --python-exit-code 1 \
        -P scripts/render-dice.py -- --board src/renderer/board-dice.webp
    blender -b --factory-startup --python-exit-code 1 \
        -P scripts/render-dice.py -- --icons public

The icons also require FFmpeg. Use a separate output path for a half-size
--draft. Add --blend dice.blend to save the editable scene with its camera and lights.
"""

import argparse
import subprocess
import sys
from itertools import product
from math import cos, pi, radians, sin
from pathlib import Path
from tempfile import TemporaryDirectory

import bmesh
import bpy
from mathutils import Matrix, Vector

# Looking along -Z, five is facing us, one is on the left and three is below.
# Each key is an outward face normal. Each value is a list of pip positions.
DIAGONAL = [(-1, 1), (1, -1)]
CORNERS = [(x, y) for x in (-1, 1) for y in (-1, 1)]
PIPS = {
    (-1, 0, 0): [(0, 0)],
    (1, 0, 0): CORNERS + [(0, 1), (0, -1)],
    (0, 0, -1): DIAGONAL,
    (0, 0, 1): CORNERS + [(0, 0)],
    (0, -1, 0): DIAGONAL + [(0, 0)],
    (0, 1, 0): CORNERS,
}
WIDTH, HEIGHT = 1312, 1199

# Three cells across each flat face. Each cell edge has 16 segments,
# so the rim matches the 64 vertices around a circular pip.
HALF_CELL = 0.21
EDGE_STEPS = 16


def add_pip(bm, center, normal, rim):
    # Revolve a shallow bowl and a short curved lip into the square opening.
    start = (rim[0].co - center).normalized()
    tangent = normal.cross(start)
    angles = [2 * pi * i / len(rim) for i in range(len(rim))]
    radial = [cos(a) * start + sin(a) * tangent for a in angles]
    # (radius, depth) in a cube that spans -1 to +1 on each axis.
    lip = [(0.204, 0), (0.198, 0), (0.192, 0.001)]
    bowl = [(0.187, 0.004)]
    for i in range(16, 0, -1):
        f = i / 16
        bowl.append((0.183 * f, 0.129 - 0.122 * f * f))
    for step, (radius, depth) in enumerate(lip + bowl):
        ring = [bm.verts.new(center + radius * d - depth * normal) for d in radial]
        for i in range(len(ring)):
            face = bm.faces.new((rim[i - 1], rim[i], ring[i], ring[i - 1]))
            face.material_index = int(step >= len(lip))
        rim = ring
    bm.faces.new(rim).material_index = 1


def add_face(bm, normal, pattern):
    # Walk every cell counterclockwise as viewed from outside the cube.
    u, v = [axis for axis in Matrix.Identity(3) if not normal.dot(axis)]
    if u.cross(v).dot(normal) < 0:
        u, v = v, u
    for x, y in product((-1, 0, 1), repeat=2):
        center = normal + (x * u + y * v) * (2 * HALF_CELL)
        rim = []
        for side, along in [(-v, u), (u, v), (v, -u), (-u, -v)]:
            for k in range(EDGE_STEPS):
                pos = center + HALF_CELL * (side + (2 * k / EDGE_STEPS - 1) * along)
                rim.append(bm.verts.new(pos))
        if (x, y) in pattern:
            add_pip(bm, center, normal, rim)
        else:
            bm.faces.new(rim)


def make_die(body, dots, *, blank_face=None):
    assert sorted(map(len, PIPS.values())) == [1, 2, 3, 4, 5, 6]
    for axis, pattern in PIPS.items():
        assert len(pattern) + len(PIPS[tuple(-n for n in axis)]) == 7
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2)
    bmesh.ops.bevel(
        bm, geom=list(bm.edges), affect="EDGES", offset=1 - 3 * HALF_CELL, segments=24, profile=0.5
    )
    # Keep the fillets. Replace the six flat faces with matching pip grids.
    panels = [f for f in bm.faces if f.calc_area() > 1]
    assert len(panels) == 6
    bmesh.ops.delete(bm, geom=panels, context="FACES_ONLY")
    bmesh.ops.subdivide_edges(
        bm,
        edges=[e for e in bm.edges if e.calc_length() > 1],
        cuts=3 * EDGE_STEPS - 1,
        use_grid_fill=True,
    )
    for axis, pattern in PIPS.items():
        add_face(bm, Vector(axis), [] if axis == blank_face else pattern)
    # Weld the cells to their neighbors and to the rounded edges.
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.00001)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    assert all(e.is_manifold and e.is_contiguous for e in bm.edges), "Open or inverted seam"
    for face in bm.faces:
        face.smooth = True
    mesh = bpy.data.meshes.new("Die")
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(body)
    mesh.materials.append(dots)
    die = bpy.data.objects.new("Die", mesh)
    bpy.context.scene.collection.objects.link(die)
    return die


def resin(name, color, *, roughness=0.229, inlay=False):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*color, 1)
    tree = material.node_tree
    bsdf = tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = 0.08 if inlay else 0.17
    bsdf.inputs["Coat Roughness"].default_value = 0.22 if inlay else 0.18
    if inlay:
        bsdf.inputs["Specular IOR Level"].default_value = 0.23
    noise = tree.nodes.new("ShaderNodeTexNoise")
    noise.location = (-660, 100)
    noise.inputs["Scale"].default_value = 135
    noise.inputs["Detail"].default_value = 3
    bump = tree.nodes.new("ShaderNodeBump")
    bump.location = (-370, 100)
    bump.inputs["Strength"].default_value = 0.19
    bump.inputs["Distance"].default_value = 0.013
    tree.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    tree.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return material


def rotation(axis, angle):
    return Matrix.Rotation(radians(angle), 3, axis)


def paint(die, body, pips):
    for slot, material in zip(die.material_slots, (body, pips), strict=True):
        slot.link = "OBJECT"
        slot.material = material


def place(die, body, pips, face, *, center, distance, angles):
    # Anchor the centers in image pixels. Depth alone determines scale.
    x, y = center
    yaw, pitch, roll = angles
    camera = bpy.context.scene.camera.data
    px = distance * camera.sensor_width / (camera.lens * WIDTH)
    die.location = ((x - WIDTH / 2) * px, (HEIGHT / 2 - y) * px, -distance)
    toward_camera = Vector((0, 0, 1)).rotation_difference(-die.location).to_matrix()
    pose = rotation("Z", roll) @ rotation("Y", yaw) @ rotation("X", -pitch)
    die.rotation_euler = (toward_camera @ pose @ face).to_euler()
    die.name = body.name
    paint(die, body, pips)


def softbox(name, location, color, energy, width, height, *, glossy=True):
    light = bpy.data.lights.new(name, "AREA")
    light.shape = "ELLIPSE"
    light.size, light.size_y = width, height
    light.energy = energy
    light.color = color
    obj = bpy.data.objects.new(name, light)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    obj.visible_glossy = glossy
    obj.rotation_euler = (Vector((0, 0, -11.5)) - obj.location).to_track_quat("-Z", "Y").to_euler()


def logo_studio(*, icon=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.color = (0.20, 0.108, 0.285)
    camera = bpy.data.cameras.new("Logo")
    camera.lens = 80
    scene.camera = bpy.data.objects.new("Logo", camera)
    scene.collection.objects.link(scene.camera)
    scene.view_settings.view_transform = "Standard"
    softbox("Key", (-2.9, 9, -8.7), (1, 0.93, 0.8), 1380, 3.4, 1.85)
    softbox("Fill", (2, 3, -1), (1, 0.95, 1), 960, 8, 8, glossy=False)
    softbox("Side", (-10, 4, -8.5), (1, 0.76, 0.55), 480, 1.9, 4.7)
    softbox("Edge", (7, 1, -12), (1, 0.83, 0.72), 360, 2.6, 4)
    softbox("Rim", (6.3, -7, -19), (0.69, 0.17, 1), 240, 4, 5)
    softbox("Bounce", (-3, -6, -11), (1, 0.16, 0.13), 126, 6, 3)

    gold = resin("Marigold", (1, 0.385, 0.001))
    purple = resin("Violet", (0.154, 0.072, 0.518))
    coral = resin("Coral", (1.0, 0.119, 0.087))
    ivory = resin("Ivory", (0.796, 0.646, 0.53), roughness=0.35, inlay=True)
    plum = resin("Plum", (0.080, 0.003, 0.053), roughness=0.31, inlay=True)

    die = make_die(gold, plum)
    violet, red = die.copy(), die.copy()
    for copy in (violet, red):
        scene.collection.objects.link(copy)
    # Rotate the same mesh through quarter turns to show 5, 4 and 3.
    five = Matrix.Identity(3)
    four = rotation("Z", 90) @ rotation("X", 90)
    three = rotation("Z", -90) @ rotation("X", -90)
    place(die, gold, plum, five, center=(390, 786), distance=9.86, angles=(28, 23, -11))
    place(violet, purple, ivory, four, center=(832, 340), distance=13.12, angles=(29, 28, -16))
    place(red, coral, ivory, three, center=(1029, 869), distance=15.05, angles=(25, 22, 6))
    if icon:
        die.hide_render = red.hide_render = True
        # Fit a square around the projected die with 2% padding per side.
        # Shift the lens to preserve the logo's perspective and lighting.
        bpy.context.view_layer.update()
        points = (violet.matrix_world @ v.co for v in violet.data.vertices)
        xs, ys = zip(*((p.x / -p.z, p.y / -p.z) for p in points))
        side = max(max(xs) - min(xs), max(ys) - min(ys)) / 0.96
        camera.lens = camera.sensor_width / side
        camera.shift_x = (min(xs) + max(xs)) / (2 * side)
        camera.shift_y = (min(ys) + max(ys)) / (2 * side)
    return scene


def render_icons(scene, output):
    # Downsample one transparent render for every tab size. Give the touch
    # icon an opaque background and extra room for rounded home-screen corners.
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as folder:
        source = Path(folder) / "violet.png"
        scene.render.filepath = str(source)
        bpy.ops.render.render(write_still=True)
        touch = (
            "color=c=0x1a1a2e:s=180x180,format=rgb24[bg];"
            "[0:v]scale=154:154:flags=lanczos[die];"
            "[bg][die]overlay=(W-w)/2:(H-h)/2:format=rgb,format=rgb24[icon]"
        )
        subprocess.run([
            "ffmpeg", "-v", "error", "-y", "-i", source,
            "-map", "0:v", "-map", "0:v", "-map", "0:v", "-c:v", "png",
            "-filter:v:0", "scale=16:16:flags=lanczos",
            "-filter:v:1", "scale=32:32:flags=lanczos",
            "-filter:v:2", "scale=48:48:flags=lanczos", output / "favicon.ico",
            "-vf", "scale=96:96:flags=lanczos", "-frames:v", "1", output / "favicon.png",
            "-filter_complex", touch, "-map", "[icon]", "-frames:v", "1",
            output / "apple-touch-icon.png",
        ], check=True)


# One column per seat in renderer/constants.js order. Each entry gives
# the body color in linear light and whether the inlay should be dark.
BOARD_COLORS = [
    ("Violet", (0.175, 0.058, 0.65), False),
    ("Coral", (0.915, 0.068, 0.048), False),
    ("Marigold", (1, 0.385, 0.001), True),
    ("Jade", (0.004, 0.485, 0.324), False),
    ("Azure", (0.018, 0.29, 0.80), False),
    ("Pink", (0.93, 0.083, 0.388), False),
    ("Lime", (0.28, 0.54, 0.02), True),
    ("Copper", (0.54, 0.178, 0.068), False),
]
WONG_COLORS = [
    ("Blue", (0.002, 0.125, 0.42), False),
    ("Orange", (0.90, 0.245, 0.001), True),
    ("Green", (0.002, 0.31, 0.14), False),
    ("Yellow", (0.97, 0.75, 0.015), True),
    ("Rose", (0.66, 0.12, 0.34), False),
    ("Sky", (0.066, 0.52, 0.91), True),
    ("Vermilion", (0.78, 0.055, 0.001), False),
    ("Silver", (0.70, 0.74, 0.85), True),  # On black land.
]
TILE_PX = 128
TILE_SIZE = 3.125  # World units across a square tile, including padding.


def sunlight(name, source, color, power, spread, *, glossy=True):
    # Parallel light keeps the highlights identical across the sheet.
    light = bpy.data.lights.new(name, "SUN")
    light.color = color
    light.energy = power
    light.angle = radians(spread)
    light.use_shadow = False
    obj = bpy.data.objects.new(name, light)
    bpy.context.scene.collection.objects.link(obj)
    obj.rotation_euler = Vector(source).to_track_quat("Z", "Y").to_euler()
    obj.visible_glossy = glossy


def orient(top, front):
    normals = {len(p): Vector(axis) for axis, p in PIPS.items()}
    y, z = normals[top], normals[front]
    assert not y.dot(z)
    return Matrix((y.cross(z), y, z))


def board_studio():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.color = (0.092, 0.049, 0.146)
    camera = bpy.data.cameras.new("Board")
    camera.type = "ORTHO"
    camera.ortho_scale = 8 * TILE_SIZE
    scene.camera = bpy.data.objects.new("Board", camera)
    scene.collection.objects.link(scene.camera)
    scene.camera.location = (0, 0, 15)
    scene.view_settings.view_transform = "Standard"
    sunlight("Key", (-4, 8, 4), (1, 0.94, 0.83), 3.25, 20)
    sunlight("Soft", (-7, 1, 4), (1, 0.88, 0.95), 1.27, 23)
    sunlight("Fill", (1, 1, 6), (1, 0.94, 1), 0.82, 25, glossy=False)
    sunlight("Rim", (7, 1, -7), (0.77, 0.55, 1), 0.75, 16, glossy=False)
    sunlight("Bounce", (-4, -5, -6), (1, 0.45, 0.18), 0.5, 22, glossy=False)
    ivory = resin("Ivory", (1, 0.92, 0.8), roughness=0.35, inlay=True)
    plum = resin("Plum", (0.05, 0.003, 0.036), roughness=0.34, inlay=True)
    # The two numbered views use the same flat panel in place of the one.
    stack = make_die(plum, ivory)
    blank = make_die(plum, ivory, blank_face=(-1, 0, 0))
    faces = [(1, 4), (5, 3), (3, 5), (4, 2), (2, 3), (6, 2), (1, 4), (5, 3)]
    for palette_index, palette in enumerate((BOARD_COLORS, WONG_COLORS)):
        for col, (name, color, dark) in enumerate(palette):
            body = resin(name, color)
            views = [
                ("Stack", stack, rotation("X", 38) @ rotation("Y", -39) @ orient(*faces[col])),
                ("Angled", blank, rotation("X", 20) @ rotation("Y", -22) @ orient(3, 1)),
                ("Face-on", blank, orient(3, 1)),
            ]
            for index, (label, model, pose) in enumerate(views):
                row = palette_index * len(views) + index
                die = model.copy()
                scene.collection.objects.link(die)
                die.name = f"{name} {label}"
                die.location = ((col - 3.5) * TILE_SIZE, (2.5 - row) * TILE_SIZE, 0)
                die.rotation_euler = pose.to_euler()
                # Neighboring tiles should never reflect or tint one another.
                die.visible_diffuse = False
                die.visible_glossy = False
                paint(die, body, plum if dark else ivory)
    bpy.data.objects.remove(stack, do_unlink=True)
    bpy.data.objects.remove(blank, do_unlink=True)
    return scene


def main():
    parser = argparse.ArgumentParser(prog=Path(__file__).name, description=__doc__)
    parser.add_argument("output", type=Path)
    view = parser.add_mutually_exclusive_group()
    view.add_argument("--board", action="store_true")
    view.add_argument("--icons", action="store_true", help="Write site icons into the output directory")
    parser.add_argument("--draft", action="store_true")
    parser.add_argument("--blend", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
    extension = ".png" if args.icons else args.output.suffix.lower()
    if extension not in (".webp", ".png"):
        parser.error("output must end in .webp or .png")
    if args.blend and args.blend.suffix.lower() != ".blend":
        parser.error("--blend must end in .blend")
    scene = board_studio() if args.board else logo_studio(icon=args.icons)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8 if args.draft else 96
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 5
    size = (8 * TILE_PX, 6 * TILE_PX) if args.board else (WIDTH, HEIGHT)
    scene.render.resolution_x, scene.render.resolution_y = (384, 384) if args.icons else size
    scene.render.resolution_percentage = 50 if args.draft else 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "WEBP" if extension == ".webp" else "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.quality = 93
    if args.blend:
        # Open the saved project on the composition, with the rig hidden.
        for area in bpy.context.screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active
                view.region_3d.view_perspective = "CAMERA"
                view.overlay.show_overlays = False
                view.shading.color_type = "MATERIAL"
        # Keep the project portable when it moves away from this checkout.
        scene.render.filepath = "//violet.png" if args.icons else "//" + args.output.name
        bpy.ops.wm.save_as_mainfile(
            filepath=str(args.blend.resolve()), compress=True, relative_remap=False
        )
    if args.icons:
        render_icons(scene, args.output.resolve())
    else:
        scene.render.filepath = str(args.output.resolve())
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__" and bpy.app.background:
    main()
