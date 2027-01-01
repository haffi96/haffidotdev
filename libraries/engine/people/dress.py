"""Cuts clothes from the surface of a body and lets Blender's cloth solver drape them."""
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
from surface import *

# Where the clothes end, in the bind pose. rider.ts paints the panels to the same lines.
SUIT = {"hem": 0.735, "sleeve": 0.135, "collar": 0.064}
VEST = {"hem": 0.925, "sleeve": 0.165, "collar": 0.069}
SHORTS = {"hem": 0.56, "waist": 0.985}
# For the snow. Trousers fall over the boots, so the legs are drawn as thick there as a boot is.
JACKET = {"hem": 0.845, "sleeve": 0.497, "collar": 0.052, "rise": 0.045}
TROUSERS = {"hem": 0.1, "waist": 1.03, "boot": 0.031}


def sleeve(p, shoulders):
    """How far along the arm a point is, and whether it is on one."""
    x = np.abs(p[:, 0]) - 0.158 - shoulders; y = p[:, 1] - 1.412
    return x * 0.66 - y * 0.75, np.abs(x * 0.75 + y * 0.66) < 0.09


def bare(p, kind, shoulders):
    """How far a point is outside a garment, metres. Negative where it covers."""
    x = np.abs(p[:, 0])
    if kind == "shorts": return np.where(x > 0.3, 1, np.maximum(SHORTS["hem"] - p[:, 1], p[:, 1] - SHORTS["waist"]))    # hands hang at this height
    if kind == "trousers": return np.where(x > 0.3, 1, np.maximum(TROUSERS["hem"] - p[:, 1], p[:, 1] - TROUSERS["waist"]))
    g = {"suit": SUIT, "vest": VEST, "jacket": JACKET}[kind]
    along, arm = sleeve(p, shoulders)
    # A round neckline on a plane that is low in front and high behind.
    rise = g.get("rise", 0)
    a = (g["collar"] - np.sqrt(x ** 2 + np.minimum(0, p[:, 1] - 1.472 - rise) ** 2 + (p[:, 2] + 0.008) ** 2))
    b = (p[:, 1] - (1.476 + rise - 0.5 * (p[:, 2] + 0.02) + 6 * x ** 2))
    collar = np.maximum(a, b) + np.maximum(0, 0.03 - np.abs(a - b)) ** 2 / 0.12
    hem = g["hem"] - (np.clip(x - 0.1, -.1, .1) * 0.15 if kind == "suit" else 0) - p[:, 1]
    return np.maximum(np.maximum(collar, hem), np.where(arm, along - g["sleeve"], -1))


def to_blender(name, p, faces):
    me = bpy.data.meshes.new(name); me.from_pydata(np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1).tolist(), [], faces.tolist()); me.update()
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o


def drape(p, rest, faces, body, body_faces, frames, grow, stiff, bend, gravity, pins=None, gap=0.0022, pressure=0.0):
    """Runs the solver from `p`, with `rest` as the cloth's own shape, and returns where it settles."""
    scene = bpy.context.scene
    b = to_blender("body", body, body_faces); b.modifiers.new("c", "COLLISION")
    b.collision.thickness_outer = gap; b.collision.cloth_friction = 12; b.collision.use_culling = False
    g = to_blender("cloth", rest, faces)
    g.shape_key_add(name="rest"); key = g.shape_key_add(name="start"); key.value = 1
    key.data.foreach_set("co", np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1).astype(np.float32).ravel())
    m = g.modifiers.new("cloth", "CLOTH"); s = m.settings
    s.quality = 6; s.mass = 0.18; s.air_damping = 2.0
    s.tension_stiffness = s.compression_stiffness = stiff; s.shear_stiffness = stiff * 0.4; s.bending_stiffness = bend
    s.tension_damping = s.compression_damping = 12; s.shear_damping = 8; s.bending_damping = 1.0
    s.rest_shape_key = g.data.shape_keys.key_blocks["rest"]; s.shrink_min = -grow
    s.effector_weights.gravity = gravity
    m.collision_settings.collision_quality = 4; m.collision_settings.distance_min = 0.0015
    if pins is not None:
        group = g.vertex_groups.new(name="pin")
        for i in np.flatnonzero(pins > 0): group.add([int(i)], float(pins[i]), "REPLACE")
        s.vertex_group_mass = "pin"; s.pin_stiffness = 1
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    for f in range(1, frames + 1): scene.frame_set(f)
    e = g.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    out = np.empty(len(e.vertices) * 3); e.vertices.foreach_get("co", out); out = out.reshape(-1, 3)
    bpy.data.objects.remove(g); bpy.data.objects.remove(b)
    return np.stack([out[:, 0], out[:, 2], -out[:, 1]], 1)


def outside(p, tree, gap):
    """Pushes points that ended up in the body back out of it."""
    q = p.copy()
    for i, v in enumerate(p):
        at, n, _, _ = tree.find_nearest(v.tolist())
        d = (v - np.array(at)) @ np.array(n)
        if d < gap: q[i] = np.array(at) + np.array(n) * gap if d > -0.02 else v
    return q


def astride(p, legs, hips, angle):
    """Turns each leg outwards about its hip by its share of `angle`. The negative angle undoes it exactly."""
    out = p.copy()
    for m, share, hip in zip((1, -1), legs.T, hips):
        a = angle * m * share; x, y = out[:, 0] - hip[0], out[:, 1] - hip[1]
        out[:, 0] = hip[0] + x * np.cos(a) - y * np.sin(a); out[:, 1] = hip[1] + x * np.sin(a) + y * np.cos(a)
    return out


def away(p, line, most=0.06):
    """Distance from each point to the nearest cut edge, given as pairs of ends."""
    ends = (line[:, 0, None] + (line[:, 1] - line[:, 0])[:, None] * np.linspace(0, 1, 9)[None, :, None]).reshape(-1, 3)
    tree = KDTree(len(ends))
    for i, v in enumerate(ends): tree.insert(v.tolist(), i)
    tree.balance()
    return np.array([min(most, tree.find(v.tolist())[2]) for v in p])


def span(form, n, pairs, rounds, lift, hold):
    """Smooths cloth hard so it bridges hollows, never letting it inside the form it lies on."""
    q = form.copy()
    for _ in range(rounds):
        q = relax(pairs, q, 5, 0.5, hold)
        q += n * np.maximum(0, lift - ((q - form) * n).sum(1))[:, None] * ~hold[:, None]
    return q


def garment(body, faces, uv, weights, legs, hips, kind, shoulders, figure, under=None):
    """Cuts `kind` from a twice subdivided body and drapes it. `legs` is each leg's share of every point.
    `under` is what is already worn. Returns cloth points that keep the index of the body point they came from."""
    f = bare(body, kind, shoulders)
    f = f if kind in ("shorts", "trousers") else np.where((body[:, 1] > 1.535) | (np.abs(body[:, 0]) > (0.57 if kind == "jacket" else 0.5)), 1, f)
    keep = (f[faces] < 0.003).all(1)
    g, used, p, w, l = compact(faces[keep], body, weights, legs); t = uv[keep]
    pairs = links(g); edge = np.zeros(len(p), bool); edge[rim(g).ravel()] = True
    # Pull the cut edge onto its line, and the rows behind it part of the way.
    share = edge.astype(float)
    for _ in range(2):
        s = np.zeros(len(p)); np.maximum.at(s, pairs[:, 0], share[pairs[:, 1]]); share = np.maximum(share, s * 0.6)
    for _ in range(6):
        d = bare(p, kind, shoulders); h = 1e-4
        grad = np.stack([(bare(p + h * np.eye(3)[k], kind, shoulders) - d) / h for k in range(3)], 1)
        near = edge & (np.abs(d) < 0.03)
        p[near] -= (grad * (d / np.maximum((grad ** 2).sum(1), 0.2))[:, None])[near]
        p = np.where(edge[:, None], p, relax(pairs, p, 1, 0.35) * (share * 0.9)[:, None] + p * (1 - share * 0.9)[:, None])
    flat = p.copy()
    # Legs apart keeps cloth from crumpling between them. A shirt only reaches the hips, and closing them again would crease it.
    SPREAD = {"suit": 0.1, "vest": 0, "jacket": 0, "shorts": 0.2, "trousers": 0.2}[kind]
    # A dress form: the body without its small shapes, since cloth would never show them. Edges keep to the skin.
    ring = np.zeros(len(p), bool); ring[rim(g).ravel()] = True
    along_edge = ~ring[pairs[:, 0]] | (ring[pairs[:, 0]] & ring[pairs[:, 1]]); pairs = pairs[along_edge]
    p = astride(p, l, hips, SPREAD); solid = astride(body, legs, hips, SPREAD); skin = solid.copy()
    if kind == "trousers":
        boot = normals(faces, solid) * (TROUSERS["boot"] * ramp(0.34, 0.27, body[:, 1]))[:, None]; solid = solid + relax(links(faces), boot, 12); p = solid[used]
    if under is not None:
        worn = astride(under["p"], under["legs"], hips, SPREAD); solid[under["from"]] = worn + normals(under["faces"], worn) * 0.0015; p = np.where(np.isin(used, under["from"])[:, None], solid[used], p)
    form = relax(pairs, p, 420 if kind == "jacket" else 70, 0.5, edge)      # padding hides the shape under it
    if kind == "trousers": form += (relax(pairs, form, 350, 0.5, edge) - form) * ramp(0.72, 0.84, flat[:, 1])[:, None]      # a roomy seat
    form += relax(pairs, normals(g, form), 6) * 0.0015 * ramp(0, 0.03, away(p, p[rim(g)]))[:, None]
    solid[used] = form
    tree = BVHTree.FromPolygons(solid.tolist(), faces.tolist())
    along, arm = sleeve(flat, shoulders); arm &= along > 0.02; y = flat[:, 1]
    q = span(form, relax(pairs, normals(g, form), 4), pairs, {"suit": 260, "vest": 220, "jacket": 260, "shorts": 60, "trousers": 90}[kind], 0.0004, snug := edge & ((kind not in ("vest", "jacket")) | arm | (y > 1.2)))
    line = rim(g); q = form + (q - form) * ramp(0, 0.05, away(p, p[line[snug[line].all(1)]]))[:, None]
    # Cloth under tension bridges hollows, so the form it settles on has none.
    if kind not in ("shorts", "trousers"): solid[used] = q; tree = BVHTree.FromPolygons(solid.tolist(), faces.tolist())
    n = relax(pairs, normals(g, q), 4); collar = edge & (y > 1.3)
    def longer(x, *bands):
        """Extra length down the body, in bands of height, width and share, for the cloth to gather up."""
        out = x.copy(); steps = np.linspace(0.4, 1.6, 600)
        extra = sum(k * np.exp(-((steps - m) / r) ** 2) for m, r, k in bands)
        out[:, 1] += np.interp(x[:, 1], steps, np.cumsum(extra) * (steps[1] - steps[0])) * np.where(arm, 0, 1); return out
    if kind == "suit":
        start = q + n * 0.003
        out = drape(start, longer(start, (1.09, .055, .17), (0.93, .05, .09), (0.8, .05, .05), (1.3, .05, .05)), g, solid, faces, 30, 0.006, 24, 1.4, 0.0, pins=edge.astype(float))
    elif kind == "vest":
        loose = 0.003 + (0.010 if figure == "man" else 0.007) * ramp(1.36, 1.1, y)
        start = q + n * np.where(arm, 0.006, loose)[:, None]
        out = drape(start, longer(start, (1.06, .07, .07)), g, solid, faces, 40, 0.005, 10, 0.2, 1.0, pins=collar.astype(float))
    elif kind == "jacket":
        # Padded, so it stands off the body and breaks into few, deep folds. Sleeves are cut long and gather at the cuff.
        start = q + n * np.where(arm, 0.014 + 0.008 * ramp(0.1, 0.3, along), 0.017 + 0.012 * ramp(1.4, 1.1, y))[:, None]
        rest = longer(start, (1.02, .06, .22), (1.2, .06, .1)); steps = np.linspace(0, 0.55, 300)
        extra = sum(k * np.exp(-((steps - m) / r) ** 2) for m, r, k in ((.27, .05, .2), (.44, .05, .3)))
        rest += np.array([0.66, -0.75, 0]) * np.sign(p[:, :1]) ** [[1, 0, 0]] * (np.interp(along, steps, np.cumsum(extra) * (steps[1] - steps[0])) * arm)[:, None]
        out = drape(start, rest, g, solid, faces, 44, 0.012, 16, 1.6, 0.7, pins=(edge & (arm | (y > 1.3))).astype(float), gap=0.011)
    elif kind == "trousers":
        start = q + n * (0.006 + 0.017 * ramp(0.96, 0.7, y) + 0.006 * ramp(0.35, 0.15, y))[:, None]
        out = drape(start, longer(start, (0.5, .07, .2), (0.24, .07, .3), (0.84, .05, .12)), g, solid, faces, 50, 0.02, 12, 0.7, 1.0, pins=ramp(0.985, 1.005, y), gap=0.004)
    else:
        start = q + n * (0.003 + 0.017 * ramp(0.93, 0.66, y))[:, None]
        out = drape(start, start, g, solid, faces, 44, 0.03, 7, 0.12, 1.0, pins=ramp(0.955, 0.97, y))
    # Cloth stretched across two limbs follows both of them.
    w = w + (relax(pairs, w, 120 if kind in ("suit", "jacket") else 40) - w) * ramp(0.01, 0.06, away(flat, flat[rim(g)]))[:, None] * (y < 1.15)[:, None]
    out = relax(pairs, outside(out, tree, 0.0016), 1, 0.3, edge)
    # A sewn edge is stiffer than the cloth beside it, and lies on the skin rather than in it.
    line = pairs[edge[pairs[:, 0]]]; out = np.where(edge[:, None], relax(line, out, 16), out); near = ramp(0.03, 0.01, away(flat, flat[rim(g)]))
    out += (outside(out, BVHTree.FromPolygons(skin.tolist(), faces.tolist()), 0.0032) - out) * near[:, None]
    return {"p": astride(out, l, hips, -SPREAD), "faces": g, "uv": t, "weights": w, "edge": edge, "flat": flat, "from": used, "legs": l, "rim": away(flat, flat[rim(g)])}
