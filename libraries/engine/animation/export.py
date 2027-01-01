"""Bake the editable board.blend controls for the engine's additive pose layer."""
from pathlib import Path
import json
import math
import bpy

here = Path(__file__).resolve().parent
bpy.ops.wm.open_mainfile(filepath=str(here / "board.blend"))
scene = bpy.context.scene
fps = scene.render.fps / scene.render.fps_base

# Vertical control bones have Y up and Z towards the nose. Rotations in degrees.
channels = [
    ("rise", "Hips", "location", 1, 1),
    ("shift", "Hips", "location", 2, 1),
    ("turn", "Chest", "rotation_euler", 1, -180 / math.pi),
    ("tilt", "Chest", "rotation_euler", 0, 180 / math.pi),
    ("frontUp", "Hand.R", "location", 1, 1),
    ("backUp", "Hand.L", "location", 1, 1),
    ("frontAlong", "Hand.R", "location", 2, 1),
    ("backAlong", "Hand.L", "location", 2, 1),
    ("flick", "Foot.R", "rotation_euler", 1, 180 / math.pi),
    ("scoop", "Foot.L", "rotation_euler", 1, 180 / math.pi),
]
lines = ["/** Board actions baked from animation/board.blend by animation/export.py. */"]
for name in ("Lip", "Pop", "Land", "Nose", "Tail", "Kick", "Shove", "Tre", "Drive", "Float"):
    action = bpy.data.actions[name]
    # The board file has one rig slot per action. Blender 5 stores its curves on that slot.
    curves = action.fcurves if hasattr(action, "fcurves") else action.layers[0].strips[0].channelbags[0].fcurves
    start, end = map(int, action.frame_range)
    lines.append(f"export const {name.lower()} = {{ fps: {fps:g}, tracks: {{")
    for channel, bone, key, index, scale in channels:
        curve = curves.find(f'pose.bones["{bone}"].{key}', index=index)
        if not curve:
            continue
        values = [round(curve.evaluate(f) * scale, 4) or 0 for f in range(start, end + 1)]
        lines.append(f"  {channel}: {json.dumps(values)},")
    lines.append("} };")
(here.parent / "src/rider/actions.ts").write_text("\n".join(lines) + "\n")
