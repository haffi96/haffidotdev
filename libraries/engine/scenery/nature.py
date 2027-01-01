"""Models the scenery both games share and exports it for the browser.

    blender -b --factory-startup --python-exit-code 1 --python libraries/engine/scenery/nature.py

Writes apps/games/public/scenery/nature.bin (meshes) and foliage.webp (leaves and needles, drawn
from modelled ones). Everything is seeded.
"""
import json, math, struct, sys
from pathlib import Path
import bpy
import numpy as np
from mathutils import Matrix, Vector, noise
from mathutils.kdtree import KDTree

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[2] / "apps/games/public/scenery"
OUT.mkdir(parents=True, exist_ok=True)
STONE, LEAF, BARK = 0, 1, 2
# Where each drawing sits in the atlas: u, v, width, height, from the top left.
ATLAS = (2048, 1024)
CELLS = {
    "needles": (0, 0, 1024, 512), "frond": (1024, 0, 1024, 512),
    "fern": (0, 512, 512, 512), "shrub": (512, 512, 512, 512),
    "spruce": (1024, 512, 256, 512), "fir": (1280, 512, 256, 512),
    "pine": (1536, 512, 256, 512), "palm": (1792, 512, 256, 512),
}

for o in list(bpy.data.objects): bpy.data.objects.remove(o)
scene = bpy.context.scene


class Mesh:
    """Triangles with everything a vertex carries: normal, atlas position, shade and how freely it sways."""
    def __init__(self):
        self.p, self.n, self.uv, self.c, self.sway, self.t = [], [], [], [], [], []

    def point(self, p, n, uv=(0, 0), shade=(1, 1, 1), kind=LEAF, sway=0.0):
        self.p.append(tuple(p)); self.n.append(tuple(Vector(n).normalized())); self.uv.append(uv)
        self.c.append((*shade, kind)); self.sway.append(sway)
        return len(self.p) - 1

    def quad(self, a, b, c, d): self.t += [(a, b, c), (b, d, c)]

    def tube(self, path, radii, sides=6, shade=(.16, .11, .08), sway=None):
        last = None
        for i, (p, r) in enumerate(zip(path, radii)):
            p = Vector(p)
            d = (Vector(path[min(i + 1, len(path) - 1)]) - Vector(path[max(i - 1, 0)])).normalized()
            x = d.orthogonal().normalized(); y = d.cross(x)
            ring = []
            for k in range(sides + 1):
                a = k / sides * math.tau
                n = x * math.cos(a) + y * math.sin(a)
                ring.append(self.point(p + n * r, n, (k / sides, i * .5), shade, BARK, sway[i] if sway else 0))
            if last:
                for k in range(sides): self.quad(last[k], last[k + 1], ring[k], ring[k + 1])
            last = ring

    def strip(self, path, across, widths, cell, normal, shades, sways, flip=False):
        """A ribbon carrying one drawing from the atlas, its stem along u."""
        u0, v0, w, h = CELLS[cell]
        last = None
        for i, (p, a, half) in enumerate(zip(path, across, widths)):
            u = (u0 + 2 + (w - 4) * i / (len(path) - 1)) / ATLAS[0]
            pair = []
            for s in (-1, 1):
                v = (v0 + 2 + (h - 4) * (.5 + .5 * s * (-1 if flip else 1))) / ATLAS[1]
                q = Vector(p) + Vector(a) * half * s
                pair.append(self.point(q, normal(q), (u, v), (shades[i],) * 3, LEAF, sways[i]))
            if last: self.quad(last[0], last[1], pair[0], pair[1])
            last = pair


def rng(seed): return np.random.default_rng(seed)


# ---- Stone ---------------------------------------------------------------------------------

def split(seed, d, girth, height, blocks):
    """How far a cliff reaches along each direction `d`: a stack of blocks that share their joints, as
    bedded rock does, each pushed out or set back from its neighbours."""
    r = rng(seed)
    dip, strike = r.uniform(.07, .17), r.uniform(0, math.tau)
    reach = np.zeros(len(d))
    z = -height
    beds = []
    while z < height:
        thick = r.uniform(.24, .62); beds.append((z, min(height, z + thick))); z += thick
    for low, high in beds:
        # Each bed steps back a little further than the one below it.
        waist = 1 - .34 * max(0, (low + high) / 2 / height) ** 1.5
        for _ in range(blocks):
            a = r.uniform(0, math.tau)
            c = np.array([math.cos(a) * girth[0] * .46 * waist, math.sin(a) * girth[1] * .46 * waist, (low + high) / 2])
            h = np.array([girth[0] * r.uniform(.3, .56) * waist, girth[1] * r.uniform(.34, .6) * waist, (high - low) / 2 * r.uniform(1, 1.16)])
            yaw = r.normal(0, .09) + .2
            turn = np.array(Matrix.Rotation(yaw, 3, "Z") @ Matrix.Rotation(dip + r.normal(0, .025), 3, Vector((math.cos(strike), math.sin(strike), 0))))
            q, o = d @ turn, -c @ turn
            with np.errstate(divide="ignore"):
                t0, t1 = (-h - o) / q, (h - o) / q
            near, far = np.minimum(t0, t1).max(1), np.maximum(t0, t1).min(1)
            reach = np.where((far > near) & (far > 0), np.maximum(reach, far), reach)
    return np.maximum(reach, .3)


def stone(seed, squash=(1, 1, 1), cuts=17, rough=.16, strata=0.0, triangles=900, worn=46.0, blocks=0):
    """A block split along joints, its edges worn a little, then weathered. Detail finer than the
    triangles comes from the shader. Normals come from the dense sculpt, not from the triangles.
    With `blocks`, a piece of cliff with that many blocks to a bed."""
    r = rng(seed)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=6, radius=1)
    o = bpy.context.object
    co = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get("co", co)
    d = co.reshape(-1, 3); d /= np.linalg.norm(d, axis=1, keepdims=True)
    planes = r.normal(size=(cuts, 3)); planes /= np.linalg.norm(planes, axis=1, keepdims=True)
    # Joints in real rock come in a few parallel families.
    for k in range(cuts):
        if k % 3: planes[k] = planes[k % 3] * (1 if k % 2 else -1) + planes[k] * .34
    planes /= np.linalg.norm(planes, axis=1, keepdims=True)
    reach = r.uniform(.66, 1.0, cuts)
    dots = np.maximum(d @ planes.T, 1e-3)
    k = worn
    # A soft minimum wears the edges round.
    radius = -np.log(np.exp(-k * np.minimum(reach / dots, 3)).sum(1) + math.exp(-k * 1.25)) / k
    offset = Vector(r.uniform(-40, 40, 3))
    if blocks: p = d * split(seed, d, squash, squash[2], blocks)[:, None]
    else: p = d * radius[:, None] * np.array(squash)
    push = np.empty(len(p))
    for i, q in enumerate(p):
        v = Vector(q) + offset
        big = noise.noise(v * 1.7) * .34 + noise.noise(v * 3.9) * .24
        ridged = 1 - abs(noise.noise(v * 2.6 + Vector((7, 1, 3)))) * 2
        small = noise.noise(v * 9.1) * .14 + noise.noise(v * 19.0) * .07
        push[i] = (big + small - max(0, ridged - .84) * .8) * rough
        if strata:
            bed = (q[2] * 5.4 + noise.noise(v * 1.1) * 1.5)
            push[i] += strata * (abs((bed % 1) - .5) * 2 - .5) * (.6 + .4 * noise.noise(Vector((0, 0, math.floor(bed) * 7.7)) + offset))
    p = p + d * push[:, None]
    o.data.vertices.foreach_set("co", p.astype(np.float32).ravel()); o.data.update()
    normals = np.empty(len(p) * 3, np.float32); o.data.vertices.foreach_get("normal", normals); normals = normals.reshape(-1, 3)
    tree = KDTree(len(p))
    for i, q in enumerate(p): tree.insert(q, i)
    tree.balance()
    hollow = np.clip(.72 + push / max(rough, .01) * .5, .35, 1)
    mod = o.modifiers.new("thin", "DECIMATE"); mod.ratio = triangles / len(o.data.polygons)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    m = Mesh()
    for v in o.data.vertices:
        near = tree.find_n(v.co, 3)
        n = sum((Vector(normals[i]) for _, i, _ in near), Vector())
        shade = float(np.mean([hollow[i] for _, i, _ in near]))
        m.point(v.co, n, (0, 0), (shade,) * 3, STONE)
    for f in o.data.polygons: m.t.append(tuple(f.vertices))
    bpy.data.objects.remove(o)
    return m


# ---- Plants --------------------------------------------------------------------------------

def conifer(seed, whorls, spread, bare, droop, full, far=False):
    """One metre tall. Branches leave the trunk in whorls, sag under their weight and turn up at the tip."""
    r = rng(seed); m = Mesh()
    bend = [(.012 * math.sin(t * 4 + seed), .012 * math.cos(t * 3 + seed), t) for t in np.linspace(0, .985, 4 if far else 8)]
    m.tube(bend, [.0135 * (1 - t[2]) ** .8 + .0012 for t in bend], 4 if far else 7, sway=[t[2] ** 2 * .3 for t in bend])
    # Gaps, growth spurts and uneven light around the trunk break up the crown.
    wind = r.uniform(0, math.tau)
    count = whorls // 2 if far else whorls
    for w in range(count):
        t = (w + r.uniform(0, .45)) / count
        z = bare + (1 - bare) * t ** .88
        if z > .975: continue
        growth = .89 + .15 * math.sin(27 * t + wind) + r.uniform(-.1, .12)
        length = spread * (1 - t) ** .92 * (.72 + .28 * min(1, t * 7)) + .016
        arms = max(3, round((6.2 if not far else 4.4) * full * (1 - .45 * t)))
        for a in range(arms):
            angle = a / arms * math.tau + w * 2.4 + r.uniform(-.3, .3)
            out = Vector((math.cos(angle), math.sin(angle), 0)); side = Vector((-out.y, out.x, 0))
            if a > 1 and r.random() < .12: continue
            l = length * growth * r.uniform(.58, 1.18) * (1 + .12 * math.sin(angle + wind))
            # Attach at the actual bent trunk, with a staggered pitch even on the distant mesh.
            root = Vector((.012 * math.sin(z * 4 + seed), .012 * math.cos(z * 3 + seed), z + r.uniform(-.011, .011)))
            lift = .52 * t - droop * (1 - t) + r.uniform(-.21, .17)
            path = []
            segs = 2 if far else 3
            for i in range(segs + 1):
                s = i / segs
                path.append(root + out * l * s * .96 + Vector((0, 0, l * (lift * s - .32 * s * s + .24 * s ** 3))))
            half = l * (.285 if not far else .46) + .005
            outer = lambda q: Vector((q.x, q.y, 0)).normalized() * .78 + Vector((0, 0, .62))
            base = .34 + .3 * t
            tilt = r.uniform(-.3, .3)
            for roll in ((tilt - .66, tilt + .66) if not far else (tilt + (-.66 if a % 2 else .66),)):
                across = side * math.cos(roll) + Vector((0, 0, math.sin(roll)))
                m.strip(path, [across] * (segs + 1), [half * .8] + [half] * segs, "needles", outer,
                    [base * r.uniform(.8, 1.1) * (1 - i / segs) + r.uniform(.78, 1.08) * i / segs for i in range(segs + 1)],
                    [(.25 * z ** 2 + .75 * (i / segs) ** 2 * l * 3) for i in range(segs + 1)], flip=a % 2 == 1)
    # The leader at the very top.
    for a in (0, math.pi / 2):
        side = Vector((math.cos(a), math.sin(a), 0))
        m.strip([Vector((0, 0, .93)), Vector((.004, 0, 1.0))], [side] * 2, [.022, .016], "needles",
            lambda q: Vector((q.x, q.y, .05)), [.8, 1], [.3, .4])
    return m


def palm(seed, far=False):
    r = rng(seed); m = Mesh()
    n = 5 if far else 12
    curve = [Vector((.16 * (t ** 1.9), .03 * math.sin(t * 3), t * .8)) for t in np.linspace(0, 1, n)]
    m.tube(curve, [.024 - .009 * i / n + (.012 if i == 0 else 0) + (0 if far else .0012 * (i % 2)) for i in range(n)], 5 if far else 8,
        (.27, .215, .16), [.15 * (i / n) ** 2 for i in range(n)])
    top = curve[-1]
    fronds = 9 if far else 17
    for f in range(fronds):
        a = f * 2.39996; rise = 1.05 - 1.45 * f / fronds
        out = Vector((math.cos(a), math.sin(a), 0)); side = Vector((-out.y, out.x, 0))
        l = r.uniform(.33, .42); segs = 3 if far else 6
        path = [top + out * l * s * (1 - .12 * s) + Vector((0, 0, l * (rise * s - (.62 + .3 * r.random()) * s * s))) for s in np.linspace(0, 1, segs + 1)]
        for roll in ((0,) if far else (-.42, .42)):
            m.strip(path, [side * math.cos(roll) + Vector((0, 0, math.sin(roll)))] * (segs + 1), [.1] * (segs + 1), "frond",
                lambda q: (q - top).normalized() * .6 + Vector((0, 0, .7)), [.5 + .5 * i / segs for i in range(segs + 1)],
                [.15 + .85 * (i / segs) ** 2 for i in range(segs + 1)])
    return m


def clump(seed, cell, blades, height, lean):
    """Ferns and low shrubs: drawings standing in a loose ring."""
    r = rng(seed); m = Mesh()
    for b in range(blades):
        a = b / blades * math.tau + r.uniform(-.4, .4)
        out = Vector((math.cos(a), math.sin(a), 0)); side = Vector((-out.y, out.x, 0))
        h = height * r.uniform(.75, 1.2); base = out * r.uniform(.0, .12)
        u0, v0, w, hh = CELLS[cell]; last = None
        for i in range(3):
            s = i / 2
            p = base + out * lean * s * s + Vector((0, 0, h * s * (1 - .2 * lean * s)))
            pair = [m.point(p + side * .5 * h * q, out * .25 + Vector((0, 0, 1)) + side * q * .3,
                ((u0 + 3 + (w - 6) * (.5 + .5 * q)) / ATLAS[0], (v0 + 3 + (hh - 6) * (1 - s)) / ATLAS[1]), (.45 + .55 * s,) * 3, LEAF, s * s * .6) for q in (-1, 1)]
            if last: m.quad(last[0], last[1], pair[0], pair[1])
            last = pair
    return m


def log(seed):
    r = rng(seed); m = Mesh()
    path = [Vector((x, .05 * math.sin(x * 1.9 + seed), .03 * math.sin(x * 3.1))) for x in np.linspace(-.5, .5, 9)]
    m.tube(path, [.052 - .02 * i / 8 + .006 * r.random() for i in range(9)], 9, (.2, .155, .125))
    for _ in range(6):
        i = int(r.integers(2, 8)); a = r.uniform(0, math.tau); d = Vector((.3, math.cos(a), math.sin(a))).normalized()
        m.tube([path[i], path[i] + d * .07, path[i] + d * r.uniform(.1, .17)], [.014, .009, .003], 5, (.2, .155, .125))
    return m


def crossed(cell, half):
    m = Mesh(); u0, v0, w, h = CELLS[cell]
    for a in (0, math.pi / 2):
        side = Vector((math.cos(a), math.sin(a), 0)); face = Vector((-side.y, side.x, 0)); ring = []
        for z in (0, 1):
            for s in (-1, 1):
                ring.append(m.point(side * half * s + Vector((0, 0, z)), side * s * .7 + face * .2 + Vector((0, 0, .5)),
                    ((u0 + 2 + (w - 4) * (.5 + .5 * s)) / ATLAS[0], (v0 + 2 + (h - 4) * (1 - z)) / ATLAS[1]), (1, 1, 1), LEAF, z * .2))
        m.quad(*ring)
    return m


# ---- Drawings ------------------------------------------------------------------------------

def leafy(draw):
    """Collects thin coloured triangles, one per needle or leaflet."""
    p, c = [], []
    def blade(a, b, half, root, tip):
        a, b = Vector((*a, 0)) if len(a) == 2 else Vector(a), Vector((*b, 0)) if len(b) == 2 else Vector(b)
        s = (b - a).cross(Vector((0, 0, 1))).normalized() * half; mid = a.lerp(b, .42)
        for tri, cols in (((a - s * .35, mid + s, mid - s), (root, tip, tip)), ((mid - s, mid + s, b), (tip, tip, tip)), ((a - s * .35, a + s * .35, mid + s), (root, root, tip))):
            p.extend(tri); c.extend(cols)
    draw(blade)
    me = bpy.data.meshes.new("leaves")
    me.from_pydata(p, [], [(i, i + 1, i + 2) for i in range(0, len(p), 3)])
    col = me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
    col.data.foreach_set("color", np.array([(*x, 1) for x in c], np.float32).ravel())
    o = bpy.data.objects.new("leaves", me); scene.collection.objects.link(o); return o


def tinted(base, r, by=.16): return tuple(max(0, x * (1 + r.uniform(-by, by))) for x in base)


def needles(blade):
    r = rng(5); wood = (.09, .06, .035)
    def twig(a, direction, length, fine, lift):
        a = np.array(a, float); d = np.array(direction, float); d /= np.linalg.norm(d); n = np.array((-d[1], d[0]))
        blade((*a, lift), (*(a + d * length), lift),   .0028 if fine else .007, wood, wood)
        for s in np.arange(.02, 1, .0085 / length):
            q = a + d * length * s
            for side in (-1, 1):
                l = .04 * (1 - .45 * s) * r.uniform(.75, 1.15)
                e = q + (n * side * .8 + d * r.uniform(.45, .8)) * l
                young = s ** 2
                tip = tinted((.039 + .066 * young, .105 + .099 * young, .061 + .021 * young), r)
                blade((*q, lift + .001), (*e, lift + .004), .0032, tuple(x * .45 for x in tip), tip)
    twig((0, 0), (1, 0), .985, False, .02)
    for k, x in enumerate(np.linspace(.06, .93, 16)):
        for side in (-1, 1):
            l = (.2 * (1 - x) ** .6 + .045) * r.uniform(.62, 1.12)
            start = (x + r.uniform(-.012, .012), 0); ang = side * r.uniform(.72, .95)
            d = (math.cos(ang), math.sin(ang)); twig(start, d, l, True, .008 * (k % 3))
            if l > .12:
                for s2 in (.35, .68):
                    for t2 in (-1, 1):
                        twig((start[0] + d[0] * l * s2, d[1] * l * s2), (math.cos(ang + t2 * .7), math.sin(ang + t2 * .7)), l * .33, True, .006)


def frond(blade):
    r = rng(8); blade((0, 0, .02), (.99, 0, .02), .011, (.17, .16, .05), (.2, .21, .06))
    for x in np.linspace(.07, .97, 74):
        for side in (-1, 1):
            l = .325 * math.sin(math.pi * min(1, .2 + x * .72)) ** .8 * r.uniform(.84, 1.05); a = r.uniform(.62, .82) + x * .2
            tip = tinted((.085, .19, .045), r, .22)
            if r.random() < .05: tip = (.24, .17, .07)
            blade((x, 0, .01 * r.random()), (min(.995, x + math.cos(a) * l * .55), side * l * math.sin(a) * 1.05, 0), .0095, tuple(v * .55 for v in tip), tip)


def fern(blade):
    r = rng(3)
    for k in range(9):
        a = math.pi / 2 + (k - 4) * .27 + r.uniform(-.06, .06); l = r.uniform(.72, .95); d = np.array((math.cos(a), math.sin(a))); n = np.array((-d[1], d[0]))
        root = np.array((.5, .01)); sag = (k - 4) * .035
        at = lambda s: root + d * l * s + np.array((sag * s * s * 2, -.1 * s * s * abs(k - 4) / 4))
        for s in np.linspace(0, .94, 9): blade((*at(s), .01), (*at(s + .07), .01), .004, (.08, .07, .02), (.1, .1, .03))
        for s in np.linspace(.12, .98, 34):
            for side in (-1, 1):
                w = .125 * math.sin(math.pi * (.12 + .86 * s)) ** .9
                tip = tinted((.075 + .03 * s, .18 + .05 * s, .035), r, .2)
                blade((*at(s), 0), (*(at(s) + n * side * w + d * w * .45), 0), .0115 * (1.15 - s), tuple(v * .5 for v in tip), tip)


def shrub(blade):
    r = rng(12)
    for k in range(560):
        a = r.uniform(.12, math.pi - .12); q = .92 * r.random() ** .55
        p = np.array((.5 + .5 * q * math.cos(a), .04 + .9 * q * math.sin(a))); z = r.random() * .1
        d = a + r.uniform(-.9, .9); l = r.uniform(.045, .085)
        tip = tinted((.06 + .05 * q, .135 + .1 * q, .035), r, .25); tip = tuple(v * (.45 + 6 * z) for v in tip)
        p = np.clip(p, .05, .93)
        blade((*p, z), (*(p + np.array((math.cos(d), math.sin(d))) * l), z), .015, tuple(v * .6 for v in tip), tip)


def emissive(image=None):
    m = bpy.data.materials.new("flat"); m.use_nodes = True; t = m.node_tree; t.nodes.clear()
    out = t.nodes.new("ShaderNodeOutputMaterial"); e = t.nodes.new("ShaderNodeEmission")
    col = t.nodes.new("ShaderNodeVertexColor"); col.layer_name = "Col"
    if image:
        tex = t.nodes.new("ShaderNodeTexImage"); tex.image = image
        mul = t.nodes.new("ShaderNodeMixRGB"); mul.blend_type = "MULTIPLY"; mul.inputs[0].default_value = 1
        bark = t.nodes.new("ShaderNodeMixRGB"); bark.inputs[0].default_value = 0
        t.links.new(col.outputs["Color"], mul.inputs[1]); t.links.new(tex.outputs["Color"], mul.inputs[2])
        t.links.new(col.outputs["Alpha"], bark.inputs[0]); t.links.new(mul.outputs[0], bark.inputs[1]); t.links.new(col.outputs["Color"], bark.inputs[2])
        t.links.new(bark.outputs[0], e.inputs["Color"])
        alpha = t.nodes.new("ShaderNodeMath"); alpha.operation = "MAXIMUM"
        t.links.new(tex.outputs["Alpha"], alpha.inputs[0]); t.links.new(col.outputs["Alpha"], alpha.inputs[1])
        clear = t.nodes.new("ShaderNodeBsdfTransparent"); mix = t.nodes.new("ShaderNodeMixShader")
        t.links.new(alpha.outputs[0], mix.inputs[0]); t.links.new(clear.outputs[0], mix.inputs[1]); t.links.new(e.outputs[0], mix.inputs[2]); t.links.new(mix.outputs[0], out.inputs["Surface"])
    else:
        t.links.new(col.outputs["Color"], e.inputs["Color"]); t.links.new(e.outputs[0], out.inputs["Surface"])
    return m


scene.render.engine = "CYCLES"; scene.cycles.samples = 24; scene.cycles.use_denoising = False; scene.cycles.transparent_max_bounces = 64
scene.render.film_transparent = True; scene.view_settings.view_transform = "Standard"; scene.render.image_settings.file_format = "PNG"; scene.render.image_settings.color_mode = "RGBA"
camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera")); camera.data.type = "ORTHO"; scene.collection.objects.link(camera); scene.camera = camera
atlas = np.zeros((ATLAS[1], ATLAS[0], 4), np.float32)


def shoot(cell, objects, centre, size, turn):
    """Renders into a cell of the atlas. `size` is the width shown, metres."""
    x, y, w, h = CELLS[cell]
    scene.render.resolution_x, scene.render.resolution_y = w, h
    camera.data.ortho_scale = max(size, size * h / w); camera.location = centre; camera.rotation_euler = turn
    path = str(Path(bpy.app.tempdir) / f"{cell}.png"); scene.render.filepath = path; bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(path); px = np.array(image.pixels[:], np.float32).reshape(h, w, 4)[::-1]
    atlas[y:y + h, x:x + w] = px
    for o in objects: bpy.data.objects.remove(o)


flat = emissive()
for cell, draw in (("needles", needles), ("frond", frond), ("fern", fern), ("shrub", shrub)):
    o = leafy(draw); o.data.materials.append(flat)
    wide = CELLS[cell][2] == 1024
    shoot(cell, [o], (.5, 0 if wide else .5, 2), 1.0, (0, 0, 0))


def picture(name):
    image = bpy.data.images.new(name, ATLAS[0], ATLAS[1], alpha=True, float_buffer=False)
    image.pixels = atlas[::-1].ravel(); image.update(); return image


def show(mesh, name, material):
    me = bpy.data.meshes.new(name); me.from_pydata(mesh.p, [], mesh.t)
    col = me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
    col.data.foreach_set("color", np.array([(*c[:3], float(c[3] != LEAF)) for c in mesh.c], np.float32).ravel())
    uv = me.uv_layers.new(name="UV")
    for loop in me.loops: u, v = mesh.uv[loop.vertex_index]; uv.data[loop.index].uv = (u, 1 - v)
    o = bpy.data.objects.new(name, me); o.data.materials.append(material); scene.collection.objects.link(o); return o


meshes = {
    "boulder0": stone(11, (1, .86, .72), rough=.1), "boulder1": stone(12, (1.05, .8, .62), 13, .1), "boulder2": stone(13, (.92, 1, .8), 21, .13),
    "boulder3": stone(14, (1.2, .74, .55), 15, .09), "cobble0": stone(15, (1, .84, .6), 30, .07, triangles=130), "cobble1": stone(16, (1, .72, .55), 24, .08, triangles=130),
    "crag0": stone(21, (.84, .58, 1.5), rough=.055, triangles=1900, blocks=4), "crag1": stone(22, (.85, .75, 1.7), rough=.06, triangles=1900, blocks=5), "crag2": stone(23, (1.35, .66, .68), rough=.05, triangles=1900, blocks=5),
    "log": log(4), "fern": clump(6, "fern", 6, .9, .45), "shrub": clump(7, "shrub", 5, .9, .22),
}
trees = {"spruce": (31, 36, .185, .06, .42, 1.0), "fir": (32, 31, .235, .05, .22, 1.1), "pine": (33, 21, .22, .36, -.06, .95)}
half = {}
leaves = emissive(picture("sheet"))
for name, args in trees.items():
    meshes[name] = conifer(*args); meshes[name + "Far"] = conifer(*args, far=True)
meshes["palm"] = palm(41); meshes["palmFar"] = palm(41, True)
for name in (*trees, "palm"):
    o = show(meshes[name], name, leaves)
    shoot(name, [o], (0, -4, .5), .5, (math.pi / 2, 0, 0))
    if name != "palm": meshes[name + "Card"] = crossed(name, .25)

sheet = picture("foliage"); sheet.filepath_raw = str(OUT / "foliage.webp"); sheet.file_format = "WEBP"
scene.render.image_settings.file_format = "WEBP"; scene.render.image_settings.quality = 88; scene.render.image_settings.color_mode = "RGBA"
sheet.save_render(str(OUT / "foliage.webp"), scene=scene)

# ---- Export --------------------------------------------------------------------------------
# Blender points z up. The games point y up, and keep x.
head, body = [], bytearray()
for name, m in meshes.items():
    p = np.array(m.p)[:, [0, 2, 1]] * (1, 1, -1); n = np.array(m.n)[:, [0, 2, 1]] * (1, 1, -1)
    size = float(np.abs(p).max())
    v = np.zeros(len(p), np.dtype([("p", "<i2", 4), ("n", "i1", 4), ("uv", "<u2", 2), ("c", "u1", 4)]))
    v["p"][:, :3] = np.round(p / size * 32767); v["p"][:, 3] = np.round(np.clip(m.sway, 0, 1) * 32767)
    v["n"][:, :3] = np.round(n * 127)
    v["uv"] = np.round(np.clip(np.array(m.uv) % 1.0000001, 0, 1) * 65535)
    c = np.array(m.c); v["c"][:, :3] = np.round(np.clip(c[:, :3], 0, 1) * 255); v["c"][:, 3] = c[:, 3]
    t = np.array(m.t, "<u2"); assert len(p) < 65536, name
    head.append({"name": name, "size": size, "vertices": len(p), "indices": t.size, "top": float(p[:, 1].max()), "at": len(body)})
    body += v.tobytes() + t.tobytes(); body += b"\0" * (-len(body) % 4)
text = json.dumps(head).encode(); text += b" " * (-len(text) % 4)
(OUT / "nature.bin").write_bytes(struct.pack("<I", len(text)) + text + body)
print({h["name"]: h["indices"] // 3 for h in head}); print("bytes", (OUT / "nature.bin").stat().st_size, (OUT / "foliage.webp").stat().st_size)
