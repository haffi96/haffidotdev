"""Makes the riders both games share and exports them for the browser.

    blender -b --factory-startup --python-exit-code 1 --python libraries/engine/people/build.py -- <sources> [rider ...]

`<sources>` holds the open (CC0) MakeHuman files the riders start from; README.md says which and where from.
Writes apps/games/public/people/<rider>.glb.gz (mesh, morphs, strands), <rider>.webp (colour) and <rider>-relief.webp
(normals in the bind pose). Everything is seeded.
"""
import gzip, hashlib, json, math, struct, subprocess, sys, time
from pathlib import Path
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
import bake
from cast import CAST
from dress import JACKET, away, bare, garment, sleeve
from groom import CENTRE, Head, groom, skull
from human import SIDES, Human, Source
from surface import *

ROOT = HERE.parents[2]
OUT = ROOT / "apps/games/public/people"
OUT.mkdir(parents=True, exist_ok=True)
SIZE = 2048
MOUTH = 1.566                       # height of the line between the lips
PART = {"skin": 0, "suit": 1, "vest": 2, "shorts": 3, "eye": 4, "head": 5, "jacket": 7, "trousers": 8, "glove": 9}
# What a rider wears away from the sea. Each outfit is a model of its own, loaded only by the games that need it.
OUTFITS = {"": None, "snow": ["trousers", "jacket"]}
ARMS = ("upperArm", "foreArm", "hand", "index", "middle", "ring", "little", "thumb")
args = sys.argv[sys.argv.index("--") + 1:]
started = time.time()
say = lambda *a: print("PEOPLE", f"{time.time() - started:6.1f} s", *a, flush=True)

game = json.loads(subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e",
    "import { BIND, JOINTS, PARENT } from './libraries/engine/src/rider/skeleton.ts'; import { CAST } from './libraries/engine/src/rider/cast.ts';"
    "console.log(JSON.stringify({ bind: BIND, joints: JOINTS, parent: PARENT, cast: CAST }))"], cwd=ROOT, check=True, capture_output=True, text=True).stdout)
JOINTS = game["joints"]
source = Source(Path(args[0]) / "mpfbsrc/data")


def kept_cloth(*a):
    """Draping takes a minute or two, so each result is kept beside the sources until something it depends on changes."""
    sha = hashlib.sha256((HERE / "dress.py").read_bytes() + (HERE / "surface.py").read_bytes())
    for x in a: sha.update(np.ascontiguousarray(x).tobytes() if isinstance(x, np.ndarray) else repr(x).encode() if not isinstance(x, dict) else x["p"].tobytes())
    file = Path(args[0]) / "cloth" / f"{sha.hexdigest()[:24]}.npz"; file.parent.mkdir(exist_ok=True)
    if not file.exists(): np.savez(file, **garment(*a))
    return dict(np.load(file))


def clear():
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    for block in (bpy.data.meshes, bpy.data.lights, bpy.data.cameras): [block.remove(b) for b in list(block)]


def triangles(faces): return np.concatenate([faces[:, [0, 1, 2]], faces[:, [0, 2, 3]]]) if faces.shape[1] == 4 else faces


def lighter(p, faces, uv, share):
    """Fewer triangles for the same shape, each corner keeping its place in the picture."""
    me = bpy.data.meshes.new("low"); me.from_pydata(p.tolist(), [], faces.tolist())
    me.uv_layers.new().data.foreach_set("uv", uv.reshape(-1))
    o = bpy.data.objects.new("low", me); bpy.context.scene.collection.objects.link(o)
    o.modifiers.new("t", "TRIANGULATE"); m = o.modifiers.new("d", "DECIMATE"); m.ratio = share
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    q = np.empty(len(e.vertices) * 3); e.vertices.foreach_get("co", q)
    f = np.empty(len(e.loops), int); e.loops.foreach_get("vertex_index", f)
    t = np.empty(len(e.loops) * 2); e.uv_layers[0].data.foreach_get("uv", t)
    bpy.data.objects.remove(o)
    return q.reshape(-1, 3), f.reshape(-1, 3), t.reshape(-1, 3, 2)


def pack(pieces):
    """Lays every piece's islands out in one square. Each comes as (faces, uv, size of each face's island)."""
    verts, faces, uv, at = [], [], [], 0
    for layer, (f, t, scale) in enumerate(pieces):
        for quad, k in zip(t, scale): verts += [(*c, layer) for c in quad]; uv += [tuple(c * k) for c in quad]
        faces += [tuple(range(at + i * f.shape[1], at + (i + 1) * f.shape[1])) for i in range(len(f))]; at += len(f) * f.shape[1]
    me = bpy.data.meshes.new("atlas"); me.from_pydata(verts, [], faces)
    me.uv_layers.new().data.foreach_set("uv", np.array(uv).ravel())
    o = bpy.data.objects.new("atlas", me); bpy.context.scene.collection.objects.link(o); bpy.context.view_layer.objects.active = o; o.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.mesh.remove_doubles(threshold=1e-7); bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=0.004, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    out = np.empty(len(me.loops) * 2); me.uv_layers[0].data.foreach_get("uv", out); out = out.reshape(-1, 2)
    bpy.data.objects.remove(o)
    at, split = 0, []
    for f, t, _ in pieces: split.append(out[at:at + t.shape[0] * t.shape[1]].reshape(t.shape)); at += t.shape[0] * t.shape[1]
    return split


def weld(faces, corners):
    """Gives a point used at several places in the picture one copy for each. Returns triangles, the points they came from and places."""
    key = np.concatenate([faces.reshape(-1, 1), np.round(corners.reshape(-1, 2) * 65535)], 1).astype(np.int64)
    row, back = np.unique(key, axis=0, return_inverse=True)
    return back.reshape(faces.shape), row[:, 0], row[:, 1:] / 65535


def rays(count, seed=3):
    """Even directions over a hemisphere about +Z, denser towards its pole."""
    i = np.arange(count) + 0.5; a = i * 2.399963 + seed; z = np.sqrt(1 - i / count); r = np.sqrt(1 - z * z)
    return np.stack([r * np.cos(a), r * np.sin(a), z], 1)


def light(p, n, tree, count=40, reach=0.16):
    """Share of the sky each point sees past the rest of the body."""
    d = rays(count); out = np.zeros(len(p))
    x = unit(np.cross(n, np.where(np.abs(n[:, :1]) < 0.9, [[1.0, 0, 0]], [[0, 1.0, 0]]))); y = np.cross(n, x)
    for i in range(len(p)):
        o = (p[i] + n[i] * 0.0012).tolist(); s = 0.0
        for v in (d[:, :1] * x[i] + d[:, 1:2] * y[i] + d[:, 2:] * n[i]).tolist():
            hit = tree.ray_cast(o, v, reach)[3]; s += 1.0 if hit is None else (hit / reach) ** 0.7
        out[i] = s / count
    return out


def depth(p, n, tree, most=0.05):
    """How much flesh lies behind each point, metres."""
    out = np.full(len(p), most); d = rays(6) * [0.5, 0.5, 1]
    x = unit(np.cross(n, np.where(np.abs(n[:, :1]) < 0.9, [[1.0, 0, 0]], [[0, 1.0, 0]]))); y = np.cross(n, x)
    # Only ears, nostrils, fingers and toes are thin enough to glow. Elsewhere a ray may just have met the mouth.
    aside, high, front = np.abs(p[:, 0]), p[:, 1], p[:, 2]
    for i in np.flatnonzero((aside > 0.5) | (high < 0.08) | (high > 1.55) & ((aside > 0.066) | (front > 0.085))):
        hits = [tree.ray_cast((p[i] - n[i] * 0.0006).tolist(), v, most)[3] for v in unit(-(d[:, :1] * x[i] + d[:, 1:2] * y[i] + d[:, 2:] * n[i])).tolist()]
        out[i] = np.mean([most if h is None else h for h in hits])
    return out


def limits(w):
    """The four strongest joints of every point, as bytes that add up to 255."""
    j = np.argsort(-w, 1)[:, :4]; k = np.take_along_axis(w, j, 1); k /= k.sum(1, keepdims=True)
    b = np.floor(k * 255 + 0.5).astype(int); b[:, 0] += 255 - b.sum(1)
    return np.where(b > 0, j, 0).astype(np.uint8), b.astype(np.uint8)


def soften(w, p, pairs):
    """Joints blend over a longer stretch than MakeHuman's, which suits deep crouches. Fingers stay crisp."""
    fine = np.array([any(n.startswith(k) for k in ("index", "middle", "ring", "little", "thumb", "toes")) for n in JOINTS])
    hold = w[:, fine].sum(1) > 0.02
    return relax(pairs, w, 3, 0.5, hold)


def eyeball(middle, radius, side):
    """A globe with the cornea standing proud of it, finest in front. Its place in the picture is where it faces."""
    rings, spokes = 18, 28; p, n, t, f = [], [], [], []
    for i in range(rings + 1):
        for k in range(spokes + 1):
            a = (i / rings) ** 1.25 * math.pi * 0.6; b = k / spokes * math.tau
            d = np.array([math.sin(a) * math.cos(b), math.sin(a) * math.sin(b), math.cos(a)])
            bulge = 1 + 0.075 * float(ramp(0.5, 0.18, math.sin(a) if a < 1.57 else 1))
            p.append(middle + d * radius * bulge); n.append(d); t.append((d[0] * 0.5 + 0.5, d[1] * 0.5 + 0.5))
            if i < rings and k < spokes:
                q = i * (spokes + 1) + k; f += [(q, q + spokes + 1, q + 1), (q + 1, q + spokes + 1, q + spokes + 2)]
    return np.array(p), np.array(n), np.array(t), np.array(f)


def write_glb(path, name, bind, m, strands):
    """A standard skinned glTF binary, compressed, with its expressions as morph targets. Strands travel as extras.
    Everything but places is rounded to bytes or shorts, which is finer than the browser draws."""
    F, U8, I8, U16, I16 = 5126, 5121, 5120, 5123, 5122
    parts, views, accessors, blob = [], [], [], b""
    def put(a, kind, shape, target=None, **more):
        nonlocal blob
        stride = {"byteStride": a.itemsize * a.shape[1]} if target == 34962 else {}; a = np.ascontiguousarray(a); blob += b"\0" * (-len(blob) % 4)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": a.nbytes, **({"target": target} if target else {}), **stride}); blob += a.tobytes()
        accessors.append({"bufferView": len(views) - 1, "componentType": kind, "count": len(a), "type": shape, **more}); return len(accessors) - 1
    V = 34962; p = m["p"].astype(np.float32); box = lambda a: {"min": a.min(0).tolist(), "max": a.max(0).tolist()}
    part = lambda a, kind: np.round(np.clip(np.pad(a, ((0, 0), (0, 1))), -1, 1) * np.iinfo(kind).max).astype(kind)     # a fourth column keeps it aligned
    short = lambda a: put(part(a, np.int16), I16, "VEC3", V, normalized=True)
    attributes = {"POSITION": put(p, F, "VEC3", V, **box(p)), "NORMAL": put(part(m["n"], np.int8), I8, "VEC3", V, normalized=True), "TEXCOORD_0": put(np.round(np.clip(m["uv"], 0, 1) * 65535).astype(np.uint16), U16, "VEC2", V, normalized=True),
        "JOINTS_0": put(m["joints"], U8, "VEC4", V), "WEIGHTS_0": put(m["weights"], U8, "VEC4", V, normalized=True), "_PAINT": put(m["paint"], U8, "VEC4", V), "_PRINT": short(m["print"] - m["p"])}
    index = put(m["faces"].astype(np.uint16).reshape(-1), U16, "SCALAR", 34963)
    morphs = [{"POSITION": short(a)} for a in m["morphs"].values()]
    inverse = np.array([[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -b[0], -b[1], -b[2], 1] for b in bind], np.float32); inverse = put(inverse, F, "MAT4")
    hair = [put(strands["points"], I16, "VEC4"), put(strands["normals"], I8, "VEC4"), put(strands["looks"], U8, "VEC4")]
    parent = game["parent"]; J = len(JOINTS); offset = [b if parent[i] < 0 else [b[k] - bind[parent[i]][k] for k in range(3)] for i, b in enumerate(bind)]
    nodes = [{"name": n, "translation": list(map(float, offset[i])), **({"children": c} if (c := [k for k, q in enumerate(parent) if q == i]) else {})} for i, n in enumerate(JOINTS)]
    doc = json.dumps({"asset": {"version": "2.0", "generator": "@haffi/engine people", "copyright": "Shapes and skins from MakeHuman, CC0"}, "extensionsUsed": ["KHR_mesh_quantization"], "extensionsRequired": ["KHR_mesh_quantization"], "scene": 0, "scenes": [{"nodes": [0, J]}],
        "nodes": nodes + [{"name": name, "mesh": 0, "skin": 0}], "skins": [{"joints": list(range(J)), "inverseBindMatrices": inverse}],
        "meshes": [{"name": name, "primitives": [{"attributes": attributes, "indices": index, "targets": morphs}], "extras": {"targetNames": list(m["morphs"]), "strands": hair, **m["extras"]}}],
        "buffers": [{"byteLength": len(blob)}], "bufferViews": views, "accessors": accessors}, separators=(",", ":")).encode()
    doc += b" " * (-len(doc) % 4); blob += b"\0" * (-len(blob) % 4)
    path.write_bytes(gzip.compress(struct.pack("<III", 0x46546C67, 2, 28 + len(doc) + len(blob)) + struct.pack("<II", len(doc), 0x4E4F534A) + doc + struct.pack("<II", len(blob), 0x004E4942) + blob, 9, mtime=0))


def build(model):
    """Makes one rider, `woman`, or the same one dressed for something else, `woman-snow`."""
    name, _, outfit = (model + "-").partition("-"); outfit = outfit.rstrip("-")
    who, role = {**CAST[name], "wears": OUTFITS[outfit] or CAST[name]["wears"]}, game["cast"][name]; wide = role["build"]["shoulders"]; rng = np.random.default_rng(5); clear()
    bind = [[p[0] + np.sign(p[0]) * wide * n.startswith(ARMS), p[1], p[2]] for n, p in zip(JOINTS, game["bind"])]
    human = Human(source, who, JOINTS, bind); say(name, "shaped")

    # The sculpt at full detail, with the columns it carries: place, joints, expressions.
    J = len(JOINTS); morphs = list(human.morphs)
    columns = np.concatenate([human.verts, human.weights, *(human.morphs[k] for k in morphs)], 1)
    coarse, uv0 = source.faces, source.uv[source.face_uv]
    f1, c1, t1 = subdivide(coarse, columns, uv0); f2, c2, t2 = subdivide(f1, c1, t1)
    bodies, kept, fine = compact(f2, c2)[0], np.unique(f2), c2[np.unique(f2)]
    place, joint = fine[:, :3], fine[:, 3:3 + J]
    joint = soften(joint, place, links(bodies))
    legs = np.stack([joint[:, [JOINTS.index(k + s) for k in ("thigh", "shin", "foot", "toes")]].sum(1) for s in SIDES], 1)
    hips = [np.array(bind[JOINTS.index("thigh" + s)]) for s in SIDES]
    worn, under = {}, None
    for kind in who["wears"]:
        under = worn[kind] = kept_cloth(place, bodies, t2, joint, legs, hips, kind, wide, role["figure"], under); say(name, kind, len(under["p"]), "points")

    # Skin that shows: the coarse body, without what the clothes hide.
    covered = np.min([bare(c1[:, :3], k, wide) for k in worn], 0)
    inside = covered < 0
    shown = (covered[coarse] > -0.022).any(1)
    if "trousers" in worn: shown &= c1[coarse][:, :, 1].max(1) > 0.25      # boots hide the feet
    # Nothing behind the lips or the lids can be seen.
    low, used, skin = compact(coarse[shown], c1); tuck = np.clip(0.004 - covered[used], 0, 0.010) / 0.010
    sn = normals(f2, c2[:, :3])[used]; sp = skin[:, :3] - sn * (tuck * 0.0065)[:, None]
    shown2 = np.repeat(shown, 16); f2s, t2s = f2[shown2], t2[shown2]

    # One picture for everything worn and bare: the face gets the most room, then hands, then limbs and cloth.
    def room(faces, p):
        c = p[faces].mean(1); return np.where(c[:, 1] > 1.46, who.get("room", 1.5), np.where(np.abs(c[:, 0]) > 0.46 + wide, 1.15, 0.72))
    island = islands(coarse[shown], uv0[shown]); scale = room(coarse[shown], c1[:, :3])
    for i in np.unique(island): scale[island == i] = np.median(scale[island == i])
    lights = {k: lighter(g["p"], g["faces"], g["uv"], {"shorts": 0.34, "jacket": 0.17}.get(k, 0.2)) for k, g in worn.items()}
    pieces = [(coarse[shown], uv0[shown], scale)] + [(g["faces"], g["uv"], np.full(len(g["faces"]), 0.86)) for g in worn.values()]
    packed = pack(pieces); say(name, "packed")
    skin_uv = packed[0]
    step = lambda t: subdivide(np.arange(t.shape[0] * 4).reshape(-1, 4), np.zeros((t.shape[0] * 4, 1)), t)[2]
    skin_uv2 = step(step(skin_uv))

    # Paint the picture. Colour comes from the chosen skin, relief from the sculpt and the folds.
    photo = bake.picture(Path(args[0]) / who["skin"])[..., :3]
    two = lambda a: np.concatenate([a[:, [0, 1, 2]], a[:, [0, 2, 3]]])
    n2 = normals(f2, c2[:, :3])
    values = np.concatenate([c2[f2s][:, :, :3], n2[f2s], t2s], 2)
    sheet, on = bake.raster(two(skin_uv2), two(values), SIZE)
    where, facing = sheet[..., :3].astype(np.float64), unit(sheet[..., 3:6].astype(np.float64))
    color = np.zeros((SIZE, SIZE, 3), np.float32); color[on] = bake.sample(photo, sheet[on][:, 6:8])
    face = on & (where[..., 1] > 1.52) & (where[..., 2] > 0.06); linear = lambda a: np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
    tone = linear(color[face]).mean(0)
    grey = (color @ [0.3, 0.55, 0.15]).astype(np.float32); pore = (grey - bake.blur(grey[..., None], on, 5)[..., 0]) * on
    facing = bake.emboss(where, facing, pore * who.get("pores", 0.0016), on)
    # The scalp takes the colour of the hair, so that none shows between locks. The browser tints skin from `tone` to the rider's own.
    eye = (human.eyes["L"][0][1] + human.eyes["R"][0][1]) / 2; head = Head(*skull(place, bodies)[:2], eye); style = {"ponytail": "swept", "knot": "swept"}.get(role["hair"], "crop")
    spot = np.nonzero(on & (where[..., 1] > eye - 0.08)); q = where[spot]; d = unit(q - CENTRE); hair = np.array(role["colors"]["hair"])
    up = head.above(d, style) + (rng.random(len(q)) - 0.5) * 0.004; flat = np.linalg.norm(q - CENTRE, axis=1) < head.radius(d) + 0.005
    share = ramp(-0.003, 0.007 if style == "swept" else 0.012, up) * flat * (0.95 if style == "swept" else 0.78 + 0.18 * ramp(0.03, 0.075, q[:, 1] - eye))
    srgb = lambda a: np.where(a <= 0.0031308, a * 12.92, 1.055 * np.maximum(a, 1e-9) ** (1 / 2.4) - 0.055)
    root = srgb(np.clip(hair * 0.62 * tone / np.array(role["colors"]["skin"]), 0, 1)); color[spot] = color[spot] * (1 - share[:, None]) + root * share[:, None]
    beard = who.get("stubble", 0)
    if beard:
        # A shaved beard: dark points too small to draw, over the jaw, the lip and under the chin.
        x, y, z = np.abs(where[spot := np.nonzero(on & (where[..., 1] > 1.5) & (where[..., 1] < 1.64))]).T
        mouth = np.hypot(x / 0.029, (y - MOUTH) / 0.0115); jaw = ramp(1.512, 1.53, y) * ramp(0.014, -0.022, y - 1.556 - 0.05 * ramp(0.025, 0.07, x)) * ramp(-0.015, 0.02, z)
        lip = 0.8 * ramp(0.036, 0.024, x) * ramp(MOUTH + 0.023, MOUTH + 0.013, y) * ramp(0.05, 0.06, z)
        share = np.maximum(jaw, lip) * ramp(0.95, 1.25, mouth) * beard * (0.45 + 0.55 * (rng.random(len(x)) < 0.4)); color[spot] *= 1 - share[:, None] * [0.5, 0.44, 0.4]
    # Lips closer to the skin round them than the photograph has them.
    spot = np.nonzero(face & (np.abs(where[..., 1] - MOUTH) < 0.016) & (np.abs(where[..., 0]) < 0.034)); c = color[spot]; x, y = where[spot][:, 0], where[spot][:, 1] - MOUTH; plain = srgb(tone); red = ramp(1.06, 1.22, c[:, 0] / np.maximum(c[:, 1], 1e-3) * plain[1] / plain[0]) * ramp(1, 0.75, np.hypot(x / 0.034, y / 0.016)) * who.get("pale", 0)
    color[spot] = c + (srgb(tone * [0.8, 0.72, 0.72]) - c) * red[:, None]
    # Nails and palms are photographed far paler than the face, and would burn out in the sun.
    lin = linear(color[on]); much = (lin @ [0.3, 0.55, 0.15]) / (tone @ [0.3, 0.55, 0.15]); color[on] = srgb(lin * (np.where(much > 1.1, 1.1 + 0.4 * (1 - np.exp(-(much - 1.1) / 0.6)), much) / np.maximum(much, 1e-4))[:, None])
    cavity = np.ones((SIZE, SIZE), np.float32)
    at = 1
    for kind, g in worn.items():
        gn = normals(g["faces"], g["p"]); corner = two(packed[at]); cloth = np.zeros((SIZE, SIZE), bool); at += 1
        vals = np.concatenate([g["p"][g["faces"]], gn[g["faces"]], g["flat"][g["faces"]], np.minimum(g["rim"], 0.06)[g["faces"]][..., None]], 2)
        s, _ = bake.raster(corner, two(vals), SIZE, None, cloth); p, n = s[..., :3].astype(np.float64), unit(s[..., 3:6].astype(np.float64))
        height = seams(kind, s[..., 6:9], s[..., 9], wide)
        soft = bake.blur(s[..., :3], cloth, 14); fold = ((s[..., :3] - soft) * n).sum(-1)
        facing[cloth] = bake.emboss(p, n, height, cloth)[cloth]; on |= cloth
        cavity[cloth] = np.clip(1 + fold[cloth] * 160, 0.25, 1); color[cloth] = np.stack([np.clip(0.5 + fold[cloth] * 120, 0, 1), cavity[cloth], np.clip(0.5 + height[cloth] * 400, 0, 1)], 1)
    bake.save(OUT / f"{model}.webp", bake.bleed(color, on), "webp:88")
    bake.save(OUT / f"{model}-relief.webp", bake.bleed((facing * 0.5 + 0.5).astype(np.float32), on), "webp:94"); say(name, "painted")

    # Everything in one mesh. paint: part, light, flesh behind (skin) or distance to the hem (cloth), slack.
    # What lies well under a garment is left out, or it would darken the cloth where it comes close.
    shirt = lambda p, faces: faces[(p[faces][:, :, 1] < 0.957).any(1)] if "vest" in worn else faces[(p[faces][:, :, 1] < 0.94).any(1)]
    whole = [(place, bodies[(np.min([bare(place, k, wide) for k in worn], 0)[bodies] > -0.022).any(1)])] + [(g["p"], shirt(g["p"], g["faces"]) if k in ("shorts", "trousers") else g["faces"]) for k, g in worn.items()]
    solid = BVHTree.FromPolygons(np.concatenate([p for p, _ in whole]).tolist(), [tuple(f + o) for (p, fs), o in zip(whole, np.cumsum([0] + [len(p) for p, _ in whole])) for f in fs.tolist() for f in [np.array(f)]])
    bare_tree = BVHTree.FromPolygons(place.tolist(), bodies.tolist())
    out = {k: [] for k in ("p", "print", "n", "uv", "joints", "weights", "paint", "faces", *morphs)}; total = 0
    def add(p, n, uv, w, part, a, b, c, faces, shifts=None, flat=None):
        nonlocal total
        j, k = limits(w); out["p"].append(p); out["print"].append(p if flat is None else flat); out["n"].append(n); out["uv"].append(np.stack([uv[:, 0], 1 - uv[:, 1]], 1)); out["joints"].append(j); out["weights"].append(k)
        q = lambda x: np.clip(np.round(np.broadcast_to(x, len(p)) * 255), 0, 255).astype(np.uint8)
        out["paint"].append(np.stack([np.broadcast_to(part, len(p)).astype(np.uint8), q(a), q(b), q(c)], 1)); out["faces"].append(faces + total); total += len(p)
        for m in morphs: out[m].append(shifts[m] if shifts else np.zeros_like(p))
    near = KDTree(len(place)); [near.insert(v, i) for i, v in enumerate(place.tolist())]; near.balance()
    w0 = joint[[near.find(v)[1] for v in skin[:, :3].tolist()]]
    seen = light(sp, sn, solid)
    # Skin tucked under a collar is dark. Its light comes from the skin beside it, so the dark does not spread out.
    pairs = links(low); seen = relax(pairs, np.where(tuck > 0, seen[tuck == 0].mean(), seen), 40, 0.6, tuck == 0); thick = depth(skin[:, :3], sn, bare_tree)
    f, v, t = weld(two(low), two(skin_uv))
    shifts = {m: skin[:, 3 + J + 3 * i:6 + J + 3 * i][v] for i, m in enumerate(morphs)}
    part, second = np.where(skin[:, 1] > 1.5, PART["head"], PART["skin"]), np.clip(thick / 0.05, 0, 1)
    if "jacket" in worn:
        # Gloves follow the hand under them, a little thicker.
        along, arm = sleeve(skin[:, :3], wide); hand = (arm & (along > JACKET["sleeve"] - 0.06)) | (np.abs(skin[:, 0]) > 0.54 + wide); sp = sp + sn * (0.0045 * hand)[:, None]
        part = np.where(hand, PART["glove"], part); second = np.where(hand, np.clip((along - JACKET["sleeve"]) / 0.051, 0, 1), second)
    add(sp[v], sn[v], t, w0[v], part[v], seen[v], second[v], 0, f, shifts)
    at = 1
    for kind, g in worn.items():
        q, f, raw = lights[kind]; gone = np.zeros(len(f), bool) if kind not in ("shorts", "trousers") or not {"vest", "jacket"} & set(worn) else (q[f][:, :, 1] >= (0.957 if kind == "shorts" else 0.94)).all(1); f, raw = f[~gone], raw[~gone]; gn = normals(g["faces"], g["p"])
        uv = moved(g["uv"], packed[at], islands(g["faces"], g["uv"]), raw); at += 1
        # A thinned point blends what the points round it carried. They are found through the picture, where the two legs never touch.
        spots, one = np.unique(np.concatenate([np.round(g["uv"].reshape(-1, 2), 6), g["faces"].reshape(-1, 1)], 1), axis=0, return_index=True); own = g["faces"].ravel()[one]
        tree = KDTree(len(own)); [tree.insert((*c, 0), i) for i, c in enumerate(spots[:, :2].tolist())]; tree.balance()
        spot = np.zeros((len(q), 2)); spot[f.ravel()] = raw.reshape(-1, 2); ids = np.array([[own[h[1]] for h in tree.find_n((*c, 0), 6)] for c in spot.tolist()])
        gap = np.linalg.norm(g["p"][ids] - q[:, None], axis=2); share = (1 / (gap + 2e-4) ** 2) * ((gap < 0.03) | (gap <= gap.min(1, keepdims=True))); share /= share.sum(1, keepdims=True)
        mix = lambda a: (a[ids] * share.reshape(*share.shape, *[1] * (a.ndim - 1))).sum(1); flat = q + mix(relax(links(g["faces"]), g["flat"] - g["p"], 150)); hem = away(flat, g["flat"][rim(g["faces"])]); gn = unit(mix(gn)); cw = mix(g["weights"])
        f, v, t = weld(f, uv)
        add(q[v], gn[v], t, cw[v], PART[kind], light(q, gn, solid)[v], np.minimum(hem[v], 0.051) / 0.051, slack(kind, flat[v]), f, flat=flat[v])
    eyes = {}
    for s in SIDES:
        middle, r = human.eyes[s]; r *= 0.985; p, n, t, f = eyeball(middle, r, s); w = np.zeros((len(p), J)); w[:, JOINTS.index("head")] = 1; eyes[s] = [*middle.tolist(), r]
        t[:, 1] = 1 - t[:, 1]; add(p, n, t, w, PART["eye"], light(p, n, solid, 32, 0.03), 0, 0, f)
    say(name, "lit")
    m = {k: np.concatenate(v) for k, v in out.items()}
    h = role["build"]["height"]; m["p"] = m["p"] * h; m["print"] = m["print"] * h; m["morphs"] = {k: m[k] * h for k in morphs}
    strands = groom(name, who, role, human, place, bodies, source, fine[:, 3 + J:]); strands["points"][:, :3] = np.round(strands["points"][:, :3] * h)
    m["extras"] = {"eyes": eyes, "tone": [float(x) for x in tone]}
    write_glb(OUT / f"{model}.glb.gz", name, (np.array(bind) * h).tolist(), m, strands)
    say(name, len(m["p"]), "points", len(m["faces"]), "triangles", len(strands["looks"]), "strands", *(f"{p.name} {p.stat().st_size // 1024} KB" for p in sorted(OUT.glob(f"{model}.*"))))


def islands(faces, uv):
    """Which connected patch of the picture each face is in."""
    key = np.round(uv.reshape(-1, 2) * 1e6).astype(np.int64); _, c = np.unique(key, axis=0, return_inverse=True); c = c.reshape(faces.shape)
    label = np.arange(c.max() + 1)
    while True:
        best = label[c].min(1); new = label.copy(); np.minimum.at(new, c.ravel(), np.repeat(best, c.shape[1])); new = new[new]
        if (new == label).all(): return label[c[:, 0]]
        label = new


def moved(raw, packed, group, uv):
    """Carries places in the source's picture to the finished one. Packing only turns, sizes and shifts whole islands."""
    tree = KDTree(len(raw)); [tree.insert((*c, 0), i) for i, c in enumerate(raw.mean(1).tolist())]; tree.balance()
    own = np.array([group[tree.find((*c, 0))[1]] for c in uv.mean(1).tolist()]); out = np.empty_like(uv)
    for i in np.unique(own):
        pick = group == i; A = np.concatenate([raw[pick].reshape(-1, 2), np.ones((pick.sum() * raw.shape[1], 1))], 1)
        out[own == i] = np.concatenate([uv[own == i], np.ones((*uv[own == i].shape[:2], 1))], 2) @ np.linalg.lstsq(A, packed[pick].reshape(-1, 2), rcond=None)[0]
    return out


def slack(kind, p):
    """How freely cloth flaps, 0 to 1."""
    y = p[:, 1]
    return ramp(0.86, 0.58, y) if kind == "shorts" else ramp(1.15, 0.93, y) * 0.5 if kind == "vest" else ramp(1.05, 0.92, y) * 0.5 if kind == "jacket" else ramp(0.6, 0.2, y) * 0.6 if kind == "trousers" else np.zeros(len(p))


def seams(kind, p, rim, wide):
    """Height of stitched seams and turned hems, metres."""
    groove = lambda d, w: np.exp(-(d / w) ** 2)
    h = 0.0007 * ramp(0.0165, 0.0145, rim) - 0.0006 * groove(rim - 0.0155, 0.0011)
    x = np.abs(p[..., 0]); y = p[..., 1]
    if kind == "suit":
        side = x - (0.082 + 0.05 * ramp(1.05, 1.38, y) + 0.018 * ramp(1.02, 0.86, y)); yoke = 1.386 - 0.034 * ramp(0.02, 0.14, x) - y
        d = np.maximum(np.maximum(side, -yoke), 0.972 + 2.4 * x * x - y); h = h + 0.0005 * groove(np.abs(d) - 0.0022, 0.0016) - 0.0007 * groove(d, 0.0009)
        # The zip down the back.
        h = h + np.where(p[..., 2] < 0, 0.0014 * ramp(0.0085, 0.006, x) * ramp(1.06, 1.065, y) - 0.0006 * groove(x - 0.0105, 0.0012) * ramp(1.05, 1.06, y), 0)
    elif kind == "vest": h = h - 0.0006 * groove(y - 1.335 - 0.02 * ramp(0, 0.16, x), 0.001)
    elif kind == "jacket":
        # A covered zip down the front, a yoke across the shoulders and slanted hand pockets.
        zip_ = np.where(p[..., 2] > 0, x, 1); h = h + 0.0016 * ramp(0.016, 0.013, zip_) - 0.0009 * groove(zip_ - 0.0175, 0.0014)
        yoke = 1.3 - 0.05 * ramp(0.02, 0.16, x) - y; h = h - 0.0009 * groove(yoke, 0.0014) + 0.0006 * groove(np.abs(yoke) - 0.0035, 0.002)
        pocket = np.maximum(np.abs(x - 0.105 + (y - 1.04) * 0.25) - 0.0035, np.abs(y - 1.04) - 0.06); h = h + np.where(p[..., 2] > 0, 0.0012 * ramp(0.006, 0.002, pocket), 0)
    elif kind == "trousers":
        side = np.where(x > 0.1, np.abs(p[..., 2] + 0.01), 1); flap = np.maximum(np.abs(p[..., 2] - 0.012) - 0.058, np.abs(y - 0.66) - 0.075); out = x > 0.13
        h = h - 0.0008 * groove(side, 0.0012) * ~(out & (flap < 0.004)) + out * (0.0016 * ramp(0.002, -0.001, flap) - 0.0009 * groove(flap - 0.002, 0.0013) - 0.0008 * groove(y - 0.705, 0.0014) * (flap < 0))
    else:
        panel = np.maximum(np.abs(p[..., 2] + 0.004) - 0.03 - (0.95 - y) * 0.045, 0.1 - x); h = h - 0.0006 * groove(panel, 0.001) + 0.0005 * groove(np.abs(panel) - 0.0025, 0.0018)
    return h.astype(np.float32)


for model in args[1:] or [f"{name}{outfit and '-'}{outfit}" for outfit in OUTFITS for name in CAST]: build(model)
