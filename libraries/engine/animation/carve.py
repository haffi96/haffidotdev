"""Block two pressure-driven actions on the board rig. Run before export.py."""
import math
from pathlib import Path

import bpy

source = Path(__file__).with_name("board.blend")
bpy.ops.wm.open_mainfile(filepath=str(source))
rig = bpy.data.objects["Board rider"]
animation = rig.animation_data
previous = animation.action
channels = [
    ("Hips", "location", 1), ("Hips", "location", 2),
    ("Chest", "rotation_euler", 1), ("Chest", "rotation_euler", 0),
    ("Hand.R", "location", 1), ("Hand.L", "location", 1),
    ("Hand.R", "location", 2), ("Hand.L", "location", 2),
]


def block(name, poses):
    old = bpy.data.actions.get(name)
    if old:
        bpy.data.actions.remove(old)
    action = bpy.data.actions.new(name)
    animation.action = action
    action.use_fake_user = True
    for frame, values in [(1, (0,) * 8), *poses]:
        for (bone, prop, index), value in zip(channels, values, strict=True):
            control = rig.pose.bones[bone]
            if prop == "rotation_euler":
                value = math.radians(value)
            getattr(control, prop)[index] = value
            control.keyframe_insert(data_path=prop, index=index, frame=frame)


# Compression leads the shoulders. The rear hand trails, leaving the
# wrist free for contact correction in the runtime IK solve.
block("Drive", [
    (6, (-.051, .023, -3, 3, .062, -.018, .053, -.029)),
    (12, (-.091, .013, -13, 8, .109, -.092, .082, -.087)),
    (19, (-.123, -.045, -24, 14, .23, -.147, .064, -.128)),
])
block("Float", [
    (5, (-.032, .013, 4, -3, .18, .25, .05, -.11)),
    (11, (-.11, .048, -9, -10, .27, .08, .1, -.18)),
    (18, (-.154, .056, -18, -14, .23, -.048, .16, -.15)),
])
animation.action = previous
bpy.context.scene.frame_set(1)
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(source), compress=True)
