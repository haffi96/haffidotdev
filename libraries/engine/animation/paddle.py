"""Author and bake the kayak control actions with Blender 4.3.

Run with -- --create once to build a new paddle.blend. Open the result
and edit the rig's Stroke, Reverse and Brace actions, then omit --create
to rebake the curves. Blender X is port, Y aft and Z up. Animate the paddle
and the torso via the paddle empty and its custom properties.
"""
from pathlib import Path
import json
import sys

import bpy

here = Path(__file__).resolve().parent
source = here / "paddle.blend"
# Frame, shaft centre (port/up/downstream, metres), dip, yaw, feather,
# torso turn, lean forward and side bend in radians. Author one blade
# and mirror the curves for opposite strokes in the game.
rest = (0, .48, .225, 0, 0, 0, 0, .13, 0)
stroke = [
    (1, *rest),
    (4, .055, .525, .282, .48, -.32, .23, -.35, .25, -.045),
    (7, .12, .505, .29, .84, -.28, .06, -.43, .28, -.1),
    (11, .18, .48, .226, .94, .015, 0, -.07, .18, -.145),
    (14, .172, .48, .145, .8, .38, -.11, .34, .095, -.115),
    (17, .125, .53, .156, .49, .47, -.58, .38, .075, -.05),
    (20, .045, .55, .197, .15, .2, -.32, .155, .09, 0),
    (22, *rest),
]
reverse = [
    (1, *rest),
    (5, .145, .5, .16, .64, .42, -.27, .39, .09, -.07),
    (8, .18, .48, .16, .87, .29, -.04, .24, .12, -.1),
    (13, .155, .49, .25, .91, -.11, .06, -.21, .19, -.11),
    (16, .105, .54, .295, .7, -.35, .29, -.385, .28, -.075),
    (19, .04, .555, .275, .3, -.22, .52, -.21, .23, -.03),
    (22, *rest),
]
brace = [
    (1, *rest),
    (6, .175, .49, .215, .12, -.21, 1.17, -.38, .44, -.46),
    (12, .14, .395, .339, .14, -.47, 1.42, -.32, .83, -.32),
    (17, .22, .45, .26, .3, .22, 1.24, .29, .49, -.57),
    (22, *rest),
]

if "--create" in sys.argv:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.frame_end = 22
    bpy.ops.object.empty_add(type='ARROWS', radius=.18)
    rig = bpy.context.object
    rig.name = "Paddle"
    rig.rotation_mode = 'XYZ'

    def ovoid(name, location, scale, parent=None):
        bpy.ops.mesh.primitive_uv_sphere_add(location=location, segments=24, ring_count=12)
        part = bpy.context.object
        part.name, part.scale, part.parent = name, scale, parent
        return part

    ovoid("Shaft", (0, 0, 0), (.76, .02, .02), rig)
    for side in (-1, 1):
        ovoid("Blade", (.829*side, 0, 0), (.199, .018, .092), rig)
        ovoid("Grip", (.33*side, 0, 0), (.058, .04, .046), rig)
    ovoid("Hull", (0, 0, .045), (.333, 1.35, .17))
    bpy.ops.object.empty_add(type='ARROWS', radius=.22, location=(0, .16, .085))
    torso = bpy.context.object
    torso.name = "Torso"
    ovoid("Jacket", (0, 0, .257), (.181, .123, .253), torso)
    ovoid("Head", (0, 0, .68), (.1, .11, .13), torso)
    for axis, channel in enumerate(("lean", "bend", "turn")):
        rig[channel] = 0.0
        driver = torso.driver_add("rotation_euler", axis).driver
        v = driver.variables.new()
        v.name = "angle"
        v.targets[0].id = rig
        v.targets[0].data_path = f'["{channel}"]'
        driver.expression = "-angle" if axis == 1 else "angle"
    rig.animation_data_create()
    for name, frames in (("Reverse", reverse), ("Brace", brace), ("Stroke", stroke)):
        action = bpy.data.actions.new(name)
        action.use_fake_user = True
        rig.animation_data.action = action
        for frame, x, y, z, dip, yaw, feather, turn, lean, bend in frames:
            rig.location = (x, -z, y)
            rig.rotation_euler = (feather, dip, yaw)
            rig["turn"], rig["lean"], rig["bend"] = float(turn), float(lean), float(bend)
            for prop in ('location', 'rotation_euler', '["turn"]', '["lean"]', '["bend"]'):
                rig.keyframe_insert(data_path=prop, frame=frame)
    bpy.ops.object.select_all(action='DESELECT')
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    scene.frame_set(7)
    bpy.ops.wm.save_as_mainfile(filepath=str(source), compress=True)
else:
    bpy.ops.wm.open_mainfile(filepath=str(source))

lines = ["/** Editable actions in libraries/engine/animation/paddle.blend. Bake with paddle.py. */"]
for name in ("Stroke", "Reverse", "Brace"):
    action = bpy.data.actions[name]
    first, last = map(int, action.frame_range)
    lines.append(f"export const {name.lower()} = {{ fps: {bpy.context.scene.render.fps}, tracks: {{")
    curves = action.fcurves if hasattr(action, "fcurves") else action.layers[0].strips[0].channelbags[0].fcurves
    for c in curves:
        key = {"location": ("x", "z", "y"), "rotation_euler": ("feather", "dip", "yaw")}.get(c.data_path)
        channel = key[c.array_index] if key else c.data_path[2:-2]
        samples = [round(c.evaluate(f) * (-1 if channel == "z" else 1), 5) or 0 for f in range(first, last + 1)]
        lines.append(f"  {channel}: {json.dumps(samples)},")
    lines.append("} };")
(here.parents[2] / "apps/games/src/kayak/actions.ts").write_text("\n".join(lines) + "\n")
