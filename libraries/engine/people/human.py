"""Shapes a person from the MakeHuman base mesh (CC0) and fits them to the games' own skeleton.

Everything is in metres, Y up, facing +Z, in the shared bind pose, before the rider's own height is applied.
"""
import gzip, json, math
from pathlib import Path
import numpy as np

SIDES = ("L", "R")
FINGERS = {"thumb": 1, "index": 2, "middle": 3, "ring": 4, "little": 5}
SCALE = 0.1082          # metres per MakeHuman unit, which brings their average person to our skeleton
EYE_LINE = 1.632    # height of the eyes, which the cameras look at

unit = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-12)


class Source:
    """The base mesh, its shape targets and the weights that come with it."""
    def __init__(self, data):
        self.data = Path(data)
        v, vt, faces, self.groups, name = [], [], [], {}, ""
        for line in open(self.data / "3dobjs/base.obj"):
            p = line.split()
            if not p: continue
            if p[0] == "v": v.append([float(x) for x in p[1:4]])
            elif p[0] == "vt": vt.append([float(x) for x in p[1:3]])
            elif p[0] == "g": name = p[1]
            elif p[0] == "f":
                c = [x.split("/") for x in p[1:]]
                ids = [int(x[0]) - 1 for x in c]
                self.groups.setdefault(name, set()).update(ids)
                if name == "body": faces.append((ids, [int(x[1]) - 1 for x in c]))
        self.verts, self.uv = np.array(v), np.array(vt)
        self.faces = np.array([f for f, _ in faces]); self.face_uv = np.array([t for _, t in faces])
        self.weights = json.load(open(self.data / "rigs/standard/weights.default.json"))["weights"]

    def target(self, name):
        d = np.zeros_like(self.verts)
        with gzip.open(self.data / f"targets/{name}.target.gz", "rt") as f:
            for line in f:
                p = line.split()
                if len(p) == 4 and p[0] != "#": d[int(p[0])] += [float(x) for x in p[1:]]
        return d

    def cube(self, v, name): return v[sorted(self.groups["joint-" + name])].mean(0)


def frame(along, hint):
    """A right-handed frame with its first axis along a bone."""
    x = unit(along); z = unit(np.cross(x, hint)); return np.stack([x, np.cross(z, x), z], 1)


def owners(joints):
    """Which of our joints takes over each MakeHuman bone."""
    out = {}
    def own(joint, *bones):
        for b in bones: out[b] = joints.index(joint)
    own("hips", "root", "spine05", "pelvis.L", "pelvis.R", "special01")
    own("spine", "spine04", "spine03"); own("chest", "spine02", "spine01", "breast.L", "breast.R")
    own("neck", "neck01", "neck02"); own("head", "neck03")
    for s in SIDES:
        own("clavicle" + s, "clavicle." + s); own("upperArm" + s, f"shoulder01.{s}", f"upperarm01.{s}", f"upperarm02.{s}")
        own("foreArm" + s, f"lowerarm01.{s}", f"lowerarm02.{s}"); own("hand" + s, f"wrist.{s}", *(f"metacarpal{i}.{s}" for i in range(1, 5)))
        for finger, i in FINGERS.items(): own(f"{finger}1{s}", f"finger{i}-1.{s}"); own(f"{finger}2{s}", f"finger{i}-2.{s}", f"finger{i}-3.{s}")
        own("thigh" + s, f"upperleg01.{s}", f"upperleg02.{s}"); own("shin" + s, f"lowerleg01.{s}", f"lowerleg02.{s}")
        own("foot" + s, f"foot.{s}"); own("toes" + s, *(f"toe{i}-{k}.{s}" for i in range(1, 6) for k in range(1, 4)))
    return out


class Human:
    def __init__(self, src, who, joints, bind):
        """`joints` and `bind` are the games' skeleton, with this rider's shoulder width."""
        self.src, self.joints, self.bind = src, joints, bind
        at = {n: np.array(bind[i]) for i, n in enumerate(joints)}
        v = src.verts.copy()
        shapes = {}
        gender = who["figure"]
        for race, share in who["race"].items(): shapes[f"macrodetails/{race}-{gender}-young"] = share
        for (muscle, weight), share in who["body"].items(): shapes[f"macrodetails/universal-{gender}-young-{muscle}muscle-{weight}weight"] = share
        shapes |= {k: a for name, a in who["shape"].items() for k in ([name.replace("*", "l"), name.replace("*", "r")] if "*" in name else [name])}
        for name, share in shapes.items(): v += src.target(name) * share
        self.morphs = {}
        for name, parts in who["morphs"].items():
            self.morphs[name] = sum(src.target(t.replace("~", race)) * k * share for t, k in parts.items() for race, share in who["race"].items())

        # Weights on our joints. Whatever moves the face belongs to the head.
        own, head = owners(joints), joints.index("head")
        w = np.zeros((len(v), len(joints)))
        for bone, rows in src.weights.items():
            j = own.get(bone, head)
            for i, a in rows: w[i, j] += a
        w[w.sum(1) == 0, head] = 1
        w /= w.sum(1, keepdims=True)

        # Carry each bone to where our skeleton has it, stretching only along its length.
        c = lambda n: src.cube(v, n)
        turn = {n: (np.zeros(3), np.zeros(3), np.eye(3) * SCALE) for n in joints}
        ground = c("ground")[1]
        place = lambda n, a, b, m: turn.__setitem__(n, (a, b, m))
        rest = lambda p, z=0.0: np.array([p[0] * SCALE, (p[1] - ground) * SCALE, p[2] * SCALE + z])
        hip = (c("l-upper-leg") + c("r-upper-leg")) / 2
        shoulder = (c("l-shoulder") + c("r-shoulder")) / 2
        hip_to, shoulder_to = (at["thighL"] + at["thighR"]) / 2, (at["upperArmL"] + at["upperArmR"]) / 2
        # The trunk stretches evenly between the hips and the shoulders.
        tall = (shoulder_to[1] - hip_to[1]) / (shoulder[1] - hip[1])
        trunk = np.diag([SCALE, tall, SCALE])
        lean = lambda y: hip_to[2] + (shoulder_to[2] - hip_to[2]) * np.clip((y - hip[1]) / (shoulder[1] - hip[1]), 0, 1)
        for n in ("hips", "spine", "chest"): place(n, hip, np.array([0, hip_to[1], hip_to[2]]), trunk)
        for s in SIDES: place("clavicle" + s, shoulder, np.array([0, shoulder_to[1], hip_to[2] + (shoulder[2] - hip[2]) * SCALE]), trunk)
        eyes = (c("l-eye") + c("r-eye")) / 2
        place("head", eyes, np.array([0, EYE_LINE, 0.0655]), np.eye(3) * SCALE * who["head"])
        a, b = c("neck"), c("head")
        low = np.array([0, hip_to[1] + (a[1] - hip[1]) * tall, hip_to[2] + (a[2] - hip[2]) * SCALE])
        high = np.array([0, EYE_LINE + (b[1] - eyes[1]) * SCALE * who["head"], 0.0655 + (b[2] - eyes[2]) * SCALE * who["head"]])
        r = np.diag([SCALE * who["neck"], (high[1] - low[1]) / (b[1] - a[1]), SCALE * who["neck"]])
        shear = np.eye(3); shear[2, 1] = ((high[2] - low[2]) - (b[2] - a[2]) * SCALE * who["neck"]) / (high[1] - low[1]); place("neck", a, low, shear @ r)

        def limb(n, a0, a1, b0, b1, hint_a, hint_b, wide=1.0):
            A, B = frame(a1 - a0, hint_a), frame(b1 - b0, hint_b)
            long = np.linalg.norm(b1 - b0) / np.linalg.norm(a1 - a0)
            place(n, a0, b0, B @ np.diag([long, SCALE * wide, SCALE * wide]) @ A.T)
        fwd = np.array([0, 0, 1.0])
        for s in SIDES:
            l, m = s.lower(), 1 if s == "L" else -1
            J = lambda n: at[n + s]
            sh, el, wr = c(f"{l}-shoulder"), c(f"{l}-elbow"), c(f"{l}-hand")
            # The elbow's hinge: square to both halves of the arm, where MakeHuman rests it slightly bent.
            hinge = np.cross(el - sh, wr - el) * m
            ours = np.array([0.75 * m, 0.66, 0]) * 1.0
            fold = lambda d, h: np.cross(unit(h), unit(d)) * m
            limb("upperArm" + s, sh, el, J("upperArm"), J("foreArm"), fold(el - sh, hinge), fwd, who["arms"])
            limb("foreArm" + s, el, wr, J("foreArm"), J("hand"), fold(wr - el, hinge), fwd, who["arms"])
            knuckles = [c(f"{l}-finger-{i}-1") for i in (2, 3, 4, 5)]
            across = knuckles[0] - knuckles[3]
            limb("hand" + s, wr, knuckles[1], J("hand"), J("middle1"), across, J("index1") - J("little1"), who["hands"])
            for finger, i in FINGERS.items():
                p = [c(f"{l}-finger-{i}-{k}") for k in (1, 2, 3, 4)]
                one, two = J(finger + "1"), J(finger + "2")
                if finger == "thumb":
                    limb(f"thumb1{s}", p[0], p[1], one, two, across, fwd, who["hands"])
                    limb(f"thumb2{s}", p[1], p[3], two, two + unit(np.array([0.5 * m, -0.78, 0.36])) * np.linalg.norm(p[3] - p[1]) * SCALE, across, fwd, who["hands"])
                else:
                    tip = np.linalg.norm(p[3] - p[1]) * SCALE
                    limb(f"{finger}1{s}", p[0], p[1], one, two, across, fwd, who["hands"])
                    limb(f"{finger}2{s}", p[1], p[3], two, two + unit(two - one + np.array([-0.004 * m, -0.002, 0])) * tip, across, fwd, who["hands"])
            th, kn, an, ball = c(f"{l}-upper-leg"), c(f"{l}-knee"), c(f"{l}-ankle"), c(f"{l}-foot-1")
            limb("thigh" + s, th, kn, J("thigh"), J("shin"), fwd, fwd, who["legs"])
            limb("shin" + s, kn, an, J("shin"), J("foot"), fwd, fwd, who["legs"])
            flat = np.array([1, 0, 1.0])
            A, B = frame((ball - an) * flat, np.array([0, 1.0, 0])), frame((J("toes") - J("foot")) * flat, np.array([0, 1.0, 0]))
            long = np.linalg.norm((J("toes") - J("foot")) * flat) / np.linalg.norm((ball - an) * flat)
            drop = J("foot")[1] / (an[1] - ground)
            place("foot" + s, an, J("foot"), B @ np.diag([long, drop, SCALE]) @ A.T); place("toes" + s, an, J("foot"), B @ np.diag([long, drop, SCALE]) @ A.T)
        out = np.zeros_like(v)
        bend = np.zeros((len(v), 3, 3))
        for j, n in enumerate(joints):
            a, b, m = turn[n]
            k = w[:, j:j + 1]
            if not k.any(): continue
            out += k * ((v - a) @ m.T + b); bend += k[:, :, None] * m
        self.verts, self.weights = out, w
        self.morphs = {k: np.einsum("vij,vj->vi", bend, d) for k, d in self.morphs.items()}
        # The sole rests on the ground.
        foot = out[:13380, 1] < 0.1
        out[:13380, 1][foot] -= out[:13380][foot][:, 1].min() * np.clip(1 - out[:13380][foot][:, 1] / 0.1, 0, 1)
        self.eyes = {}
        for s in SIDES:
            ball = out[sorted(src.groups[f"helper-{s.lower()}-eye"])]
            middle = (ball.min(0) + ball.max(0)) / 2
            self.eyes[s] = (np.array([middle[0], middle[1], ball[:, 2].max() - np.ptp(ball[:, 0]) / 2]), np.ptp(ball[:, 0]) / 2)
