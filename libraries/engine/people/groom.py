"""Grows hair, brows and lashes strand by strand on a finished head. The browser draws each strand as a thin ribbon."""
import math
import numpy as np
from mathutils.bvhtree import BVHTree
from surface import *

POINTS = 10                         # per strand; mesh.ts reads the same number
HAIR, BROW, LASH = 0, 1, 2
PRECISION = 16000                   # places are stored in steps of 1/16000 m
CENTRE = np.array([0, 1.665, -0.012])
# The ponytail hangs from the head joint by three links. skeleton.ts holds the same places.
TAIL = np.array([[0, 1.69, -0.105], [0, 1.655, -0.185], [0, 1.575, -0.235], [0, 1.43, -0.262]])
T = np.linspace(0, 1, POINTS)
# Height of the hairline over the eyes, by angle from straight ahead to the nape, degrees.
LINE = {
    "swept": ([0, 18, 34, 48, 58, 67, 73, 81, 88, 100, 112, 126, 145, 180], [.073, .0735, .068, .050, .030, .010, -.010, -.014, .002, .006, -.014, -.038, -.052, -.057]),
    "crop": ([0, 20, 36, 46, 56, 66, 73, 81, 88, 100, 112, 126, 145, 180], [.064, .065, .061, .042, .026, .006, -.014, -.018, .002, .006, -.014, -.040, -.055, -.060]),
}


class Head:
    """The skull as a radius in every direction from its middle, so hair can be combed over it without collisions."""
    W, H = 256, 128
    def __init__(self, points, faces, eye):
        self.eye = eye; tree = BVHTree.FromPolygons(points.tolist(), faces.tolist())
        a = (np.arange(self.W) + .5) / self.W * math.tau - math.pi; b = (np.arange(self.H) + .5) / self.H * math.pi - math.pi / 2
        A, B = np.meshgrid(a, b); d = np.stack([np.sin(A) * np.cos(B), np.sin(B), np.cos(A) * np.cos(B)], -1)
        r = np.array([[(tree.ray_cast((CENTRE + v * .03).tolist(), v.tolist(), .3)[3] or .07) + .03 for v in row] for row in d])
        # Ears are not skull: fill them in from round about.
        p = CENTRE + d * r[..., None]; ear = (np.abs(p[..., 0]) > .05) & (np.abs(p[..., 2] + .012) < .05) & (p[..., 1] < eye + .03) & (p[..., 1] > eye - .06)
        side = (np.abs(d[..., 0]) > .55) & (d[..., 1] < .1) & (d[..., 1] > -.62) & (np.abs(d[..., 2]) < .62); hole = ear | side
        for _ in range(400):
            s = (np.roll(r, 1, 1) + np.roll(r, -1, 1) + np.roll(r, 1, 0) + np.roll(r, -1, 0)) / 4; r = np.where(hole, s, r)
        self.r = r
    def radius(self, d):
        x = (np.arctan2(d[..., 0], d[..., 2]) + math.pi) / math.tau * self.W - .5; y = (np.arcsin(np.clip(d[..., 1], -1, 1)) + math.pi / 2) / math.pi * self.H - .5
        i, j = np.floor(x).astype(int), np.clip(np.floor(y).astype(int), 0, self.H - 2); u, v = x - i, np.clip(y - j, 0, 1); g = lambda i, j: self.r[j, i % self.W]
        return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v
    def on(self, d, lift=0): return CENTRE + d * (self.radius(d) + lift)[..., None]
    def normal(self, d):
        x = unit(np.cross(d, [0.013, 1, 0.02])); y = np.cross(d, x); e = .05
        g = lambda v: self.on(unit(d + v * e)) - self.on(unit(d - v * e)); return unit(np.cross(g(x), g(y)))
    def above(self, d, style):
        """How far inside the hairline a direction is, metres."""
        p = self.on(d); a = np.degrees(np.abs(np.arctan2(d[..., 0], d[..., 2])))
        # No hairline is a clean line.
        b = np.arctan2(d[..., 0], d[..., 2]); rough = .0016 * np.sin(b * 13 + .5) + .0008 * np.sin(b * 29 + 1) + .0004 * np.sin(b * 61 + 2)
        return p[..., 1] - self.eye - np.interp(a, *LINE[style]) - rough
    def clear(self, p, lift):
        """Lifts points out of the skull."""
        v = p - CENTRE; l = np.linalg.norm(v, axis=-1); d = v / l[..., None]; return CENTRE + d * np.maximum(l, self.radius(d) + lift)[..., None]


class Groom:
    def __init__(self, seed): self.rng = np.random.default_rng(seed); self.all = []
    def add(self, p, n, kind, width, along=None, shift=None, tone=None):
        m = len(p); f = lambda v, c=(): np.broadcast_to(np.asarray(v, float), (m, *c))
        self.all.append((p, unit(np.broadcast_to(n, p.shape)), np.full(m, kind), f(width), np.full((m, POINTS), -1.) if along is None else along, f(0 if shift is None else shift, (3,)), self.rng.random(m) if tone is None else tone))
    def directions(self, n): return unit(self.rng.normal(size=(n, 3)))
    def roots(self, head, count, style, test=None, low=0.0005):
        got = []
        while sum(map(len, got)) < count:
            d = self.directions(count * 4); ok = head.above(d, style) > low
            if test is not None: ok &= test(d)
            got.append(d[ok])
        return np.concatenate(got)[:count]


def slerp(a, b, t):
    w = np.arccos(np.clip((a * b).sum(-1, keepdims=True), -1, 1)); s = np.maximum(np.sin(w), 1e-5); return (a * np.sin((1 - t) * w) + b * np.sin(t * w)) / s


def wander(rng, n, size, waves=2.2):
    """A smooth sideways drift along each strand, in two directions."""
    ph = rng.random((n, 4)) * math.tau; k = waves * (0.7 + 0.6 * rng.random((n, 2)))
    return np.stack([np.sin(T * k[:, :1] * 3 + ph[:, :1]) - np.sin(ph[:, :1]), np.sin(T * k[:, 1:] * 3 + ph[:, 1:2]) - np.sin(ph[:, 1:2])], -1) * size


def swept(g, head, tie, count, lift, style="swept", messy=1.0):
    """Hair drawn back over the head to where it is tied, loose enough to stand off the scalp."""
    rng = g.rng; pole = unit(tie - CENTRE); reach = np.linalg.norm(tie - CENTRE)
    def back(d, end, layer, wave, width, puff=0.0):
        n = len(d); stop = slerp(d, pole[None], np.maximum(0, 1 - .09 / np.maximum(np.arccos(np.clip(d @ pole, -1, 1)), .1))[:, None])
        t = T[None, :, None] * np.broadcast_to(end, n)[:, None, None]
        v = slerp(d[:, None], stop[:, None], t); side = unit(np.cross(v, pole))
        # Locks: neighbours share a drift, each strand adds a little of its own.
        a = np.arctan2(side @ [1, 0, 0], side @ [0, 1, 0]); lock = np.sin(a[:, :1] * 11 + 2) + .6 * np.sin(a[:, :1] * 23 + 1)
        arc = t[..., 0] * (1 - t[..., 0]) * 4
        v = unit(v + side * (arc * (wave * np.sin(t[..., 0] * 5 + lock * 1.7) + .012 * lock * messy))[..., None])
        depth = np.broadcast_to(layer, n)[:, None]; rise = ramp(0, .16, t[..., 0])
        crown = lift * np.clip(v[..., 1] * 1.25 + .1, 0, 1) * ramp(0, .3, t[..., 0]) * ramp(1.02, .6, t[..., 0])
        r = head.radius(v) + .0012 * rise + depth * rise + crown + (lock * .0011 * messy) * arc + np.broadcast_to(puff, n)[:, None] * np.sin(np.minimum(1, t[..., 0] * 1.05) * math.pi)
        # All of it runs in under the tie.
        r = r * (1 - ramp(.8, 1, t[..., 0])) + np.minimum(r, reach + .002 + depth * .6) * ramp(.8, 1, t[..., 0])
        p = CENTRE + v * r[..., None]; g.add(p, unit(v + head.normal(v) * .8), HAIR, width)
    d = g.roots(head, int(count * .62), style); back(d, 1, rng.random(len(d)) ** 1.2 * .0042, .03, .8 + .45 * rng.random(len(d)))
    # Dense along the hairline, fine at the very edge.
    d = g.roots(head, int(count * .3), style, lambda d: head.above(d, style) < .007 * rng.random(len(d)) ** .7 + .0005, -.003); e = head.above(d, style)
    back(d, 1, .0004 + rng.random(len(d)) * .0024, .03, np.where(e < .0008, .34, .55 + .35 * rng.random(len(d))))
    n = int(count * .1); d = g.roots(head, n, style, lambda d: head.above(d, style) < .005, -.004); back(d, .08 + .2 * rng.random(n), .0006, .1, .17, .001 + .004 * rng.random(n))
    n = int(count * .03); d = g.roots(head, n, style, None, .004); back(d, .3 + .7 * rng.random(n), .002, .12, .15, .003 + .013 * rng.random(n) ** 2)


def ponytail(g, head):
    rng = g.rng; tie = TAIL[0]; swept(g, head, tie, 4600, .006)
    # Wisps that got away at the temples and hang by the cheeks.
    n = 90; s = np.sign(rng.random(n) - .5); a = np.radians(56 + 14 * rng.random(n)); d = unit(np.stack([np.sin(a) * s, .33 + .1 * rng.random(n), np.cos(a)], 1)); root = head.on(d)
    fall = np.stack([s[:, None] * (.004 + .010 * np.sin(T * 2.6)), -T * (.05 + .05 * rng.random(n))[:, None], .010 * np.sin(T * 2.2) - .012 * T ** 2 + 0 * s[:, None]], -1)
    p = root[:, None] + fall; p[..., [0, 2]] += wander(rng, n, .004, 1.6) * T[None, :, None]; g.add(head.clear(p, .002), unit(d)[:, None], HAIR, .2 + .15 * rng.random(n))
    # The tail itself: locks that part, wave and end at different lengths.
    def curve(q):
        pts = np.concatenate([[2 * TAIL[0] - TAIL[1]], TAIL, [2 * TAIL[3] - TAIL[2]]]); i = np.clip(np.floor(q).astype(int), 0, 2); u = (np.minimum(q, 3) - i)[..., None]
        a, b, c, d = (pts[i + k] for k in range(4)); return .5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u ** 2 + (3 * b - a - 3 * c + d) * u ** 3) + np.maximum(q - 3, 0)[..., None] * (TAIL[3] - TAIL[2])
    n = 1700; L = 26; la, lr, ll, lp = rng.random(L) * math.tau, .25 + .75 * rng.random(L) ** .5, .86 + .26 * rng.random(L), rng.random(L) * math.tau
    k = rng.integers(0, L, n); loose = rng.random(n) < .07; a = rng.random(n) * math.tau; rad = np.sqrt(rng.random(n)) * .9 + .1
    q = T[None] * (3 * ll[k] * (.72 + .3 * rng.random(n) ** .5))[:, None]; mid = curve(q); ahead = unit(curve(np.minimum(q + .05, 3.2)) - curve(np.maximum(q - .05, 0))); up = unit(np.cross([1, 0, 0], ahead))
    pull = ramp(.3, 2.2, q) * np.where(loose, .15, .62)[:, None]
    ox = (np.cos(a) * rad)[:, None] * (1 - pull) + (np.cos(la[k]) * lr[k])[:, None] * pull; oy = (np.sin(a) * rad)[:, None] * (1 - pull) + (np.sin(la[k]) * lr[k])[:, None] * pull
    wide = np.interp(q, [0, .12, .5, 1, 1.6, 2.2, 2.8, 3.3], [.011, .017, .027, .032, .034, .032, .025, .014]) * np.where(loose, 1.2, 1)[:, None]
    wave = .0042 * ramp(.5, 2.4, q); ox, oy = ox * wide + np.sin(q * 3.1 + lp[k][:, None]) * wave, oy * wide + np.cos(q * 2.7 + lp[k][:, None] * 2) * wave
    sway = wander(rng, n, .0016) * np.where(loose, 2.5, 1)[:, None, None]; off = (ox + sway[..., 0])[..., None] * [1, 0, 0] + (oy + sway[..., 1])[..., None] * up
    g.add(mid + off, unit(off + up * .002), HAIR, np.where(loose, .2, .7 + .45 * rng.random(n)), np.minimum(q, 3))
    # The band, wound from its own strands.
    n = 70; a0 = rng.random(n) * math.tau; a = a0[:, None] + T * 1.6; ax = unit(TAIL[1] - TAIL[0]); u = np.array([1., 0, 0]); w = np.cross(ax, u); z = rng.random(n)[:, None]
    nrm = np.cos(a)[..., None] * u + np.sin(a)[..., None] * w; g.add(tie + ax * ((z - .3) * .012)[..., None] + nrm * (.0135 + .0015 * np.sin(z * math.pi))[..., None], nrm, HAIR, 1.1, tone=np.full(n, 2.))


def knot(g, head):
    rng = g.rng; ball = np.array([0, 1.741, -.108]); tie = ball + unit(CENTRE - ball) * .026; swept(g, head, tie, 4600, .004, messy=.8)
    # A bun: thick ropes wound round one another, with ends poking out.
    n = 1500; R = 11; k = rng.integers(0, R, n); ax = unit(ball - CENTRE); u = unit(np.cross(ax, [1, 0, 0])); w = np.cross(ax, u)
    tilt = (np.arange(R) / R * math.tau)[k]; start = rng.random(n) * math.tau; span = 1.5 + 1.2 * rng.random(n); a = start[:, None] + T * span[:, None]
    lean = .95; e1 = np.cos(tilt)[:, None] * u + np.sin(tilt)[:, None] * w; e2 = unit(np.cross(ax, e1) * math.cos(lean) + ax * math.sin(lean))
    c = np.cos(a)[..., None] * e1[:, None] + np.sin(a)[..., None] * e2[:, None]; across = unit(np.cross(e1, e2)); ring = rng.random(n) * math.tau; fat = .0105 * np.sqrt(rng.random(n))
    twist = ring[:, None] + a * 1.5; p = ball + c * (.0265 + fat[:, None] * np.cos(twist))[..., None] * [1, .92, 1] + across[:, None] * (fat[:, None] * np.sin(twist))[..., None]
    g.add(p, unit(p - ball), HAIR, .75 + .4 * rng.random(n))
    n = 60; d = unit(rng.normal(size=(n, 3)) + ax * .8); p = ball + d[:, None] * (.03 + T[None, :, None] * (.012 + .022 * rng.random(n))[:, None, None]); p[..., 1] -= .012 * T ** 2; p[..., [0, 2]] += wander(rng, n, .003); g.add(p, d[:, None], HAIR, .22)


def coils(g, head, count, size, length, style, top=None, clumps=420, width=.5):
    """Springs of hair that leave the scalp together and part near their ends."""
    rng = g.rng; c = g.roots(head, clumps, style); d = g.roots(head, count, style); k = np.argmax(d @ c.T, 1)
    e = head.above(d, style); full = ramp(-.002, .03, e)
    long = length * (.55 + .45 * full) * (.75 + .4 * rng.random(count)) * (1 if top is None else top(d))
    root = head.on(d); cn = unit(head.normal(c) + [0, .25, -.05]); droop = np.array([0, -.28, 0])
    t = T[None, :, None]; grow = unit(head.normal(d) * .5 + cn[k] * .5)[:, None]; axis = root[:, None] * (1 - t * .55) + (root + (head.on(c)[k] - root) * .9)[:, None] * t * .55 + (grow * t + droop * t ** 2 * .6) * long[:, None, None]
    x = unit(np.cross(cn[k], unit(rng.normal(size=(clumps, 3)))[k])); y = np.cross(cn[k], x)
    spin = rng.choice([-1, 1], clumps)[k]; phase = (rng.random(clumps) * math.tau)[k] + rng.normal(size=count) * .55; turns = (1.5 + .9 * rng.random(clumps))[k] * long / length
    a = phase[:, None] + T * math.tau * (turns * spin)[:, None]; r = size * (.75 + .5 * rng.random(clumps))[k][:, None] * ramp(0, .25, T) * (1 + .25 * rng.random(count))[:, None]
    p = axis + (np.cos(a) * r)[..., None] * x[:, None] + (np.sin(a) * r)[..., None] * y[:, None]
    g.add(head.clear(p, .0012), unit(p - CENTRE + head.normal(d)[:, None] * .03), HAIR, width * (.8 + .5 * rng.random(count)))


def curls(g, head): coils(g, head, 6000, .0082, .07, "crop", lambda d: .7 + .45 * np.clip(d[:, 1], 0, 1), 460, .6)


def crop(g, head):
    """Tight short coils on top, faded to stubble at the sides."""
    rng = g.rng; high = lambda d: ramp(.045, .078, head.on(d)[:, 1] - head.eye)
    coils(g, head, 7200, .0027, .019, "crop", lambda d: .3 + .75 * high(d), 1500, .62)
    n = 1700; d = g.roots(head, n, "crop", lambda d: high(d) < .75); p = head.on(d); q = head.normal(d); long = (.0015 + .005 * high(d)) * (.7 + .6 * rng.random(n)); lay = unit(q * .7 + [0, -.5, -.3] + rng.normal(size=(n, 3)) * .25)
    g.add(p[:, None] + lay[:, None] * (T[None] * long[:, None])[..., None], q[:, None], BROW, .2)


def skull(place, faces):
    """Points and faces of the head alone, and which points of the body they are."""
    top = place[:, 1] > 1.48; kept = faces[top[faces].all(1)]; used, f = np.unique(kept, return_inverse=True); return place[used], f.reshape(kept.shape), used


def groom(name, who, role, human, place, faces, source, morphs):
    """Strands as the integers the browser reads."""
    g = Groom({"woman": 11, "man": 23, "kai": 37, "ines": 53}[name]); eye = (human.eyes["L"][0][1] + human.eyes["R"][0][1]) / 2
    bone, f, used = skull(place, faces); head = Head(bone, f, eye); {"ponytail": ponytail, "knot": knot, "crop": crop, "curls": curls}[role["hair"]](g, head)
    tree = BVHTree.FromPolygons(bone.tolist(), f.tolist()); look = role["face"]; rng = g.rng; blink = morphs[used][:, :3]
    for s, m in (("L", 1), ("R", -1)):
        c, r = human.eyes[s]
        # Brows: upright by the nose, then sweeping out and down.
        n = int(430 * math.sqrt(look["browHair"])); t = rng.random(n) ** .9; B = who.get("brow", {})
        thick = (.0044 + (.0013 - .0044) * t ** 1.5) * look["browHair"]; v = rng.random(n) * 2 - 1
        x = c[0] + m * (-.0165 + .0385 * t); y = c[1] + B.get("height", .0185) + B.get("arch", .0065) * np.sin(t * 2.35) - .0035 * t + v * thick
        hit = [tree.ray_cast((a, b, .2), (0, 0, -1)) for a, b in zip(x.tolist(), y.tolist())]; p = np.array([h[0] for h in hit]); q = np.array([h[1] for h in hit])
        rise = .95 + (-.3 - .95) * ramp(0, .45, t) - v * .35; d = np.stack([np.cos(rise) * m, np.sin(rise), 0 * rise], 1); d = unit(d - q * (d * q).sum(1, keepdims=True)); d = unit(d + q * .16)
        long = (.0078 - .0018 * t) * (.75 + .5 * rng.random(n)); g.add(p[:, None] + d[:, None] * (long[:, None] * T)[..., None] - q[:, None] * (.0014 * T ** 2)[None, :, None], q[:, None], BROW, .24 + .1 * rng.random(n))
        # Lashes stand on the edges of the lids, which MakeHuman marks with planes of its own.
        for up, tag, count in ((1, "1", 120), (-1, "2", 50)):
            ids = sorted(i for k, v in source.groups.items() if k.startswith(f"helper-{s.lower()}-eyelashes") for i in v); P = human.verts[ids]; B_ = human.morphs["blink"][ids]
            d = np.linalg.norm(P - c, axis=1); edge = d < np.percentile(d, 45); upper = (P[:, 1] > np.interp(P[:, 0], [c[0] - r, c[0] + r], [c[1], c[1]])) == (up > 0); P, B_ = P[edge & upper], B_[edge & upper]
            if len(P) < 3: continue
            o = np.argsort(P[:, 0]); P, B_ = P[o], B_[o]; u = np.sort(rng.random(count)) * .96 + .02; X = P[0, 0] + (P[-1, 0] - P[0, 0]) * u; at = np.stack([np.interp(X, P[:, 0], P[:, k]) for k in range(3)], 1); shift = np.stack([np.interp(X, P[:, 0], B_[:, k]) for k in range(3)], 1)
            out = ((X - c[0]) * m / r); d = unit(np.stack([(out * .55 + .1) * m + rng.normal(size=count) * .07, np.full(count, -.1 if up > 0 else -.45), np.full(count, .9)], 1))
            size = (.0042 + .0045 * look["lashes"] if up > 0 else .0018 + .0016 * look["lashes"]) * (.62 + .42 * ramp(-.9, .7, out)) * (.8 + .3 * rng.random(count))
            p = at[:, None] + d[:, None] * (size[:, None] * T * (1 - .22 * T))[..., None]; p[..., 1] += up * size[:, None] * (.62 if up > 0 else .2) * T ** 2; g.add(p, unit(at - c)[:, None], LASH, (.2 if up > 0 else .1) * (.7 + .5 * look["lashes"]), shift=shift)
    p, n, kind, width, along, shift, tone = (np.concatenate(x) for x in zip(*g.all))
    # Light: how much hair lies between each point and the open air.
    cell = .004; low = p.reshape(-1, 3).min(0) - .03; dims = np.ceil((p.reshape(-1, 3).max(0) + .03 - low) / cell).astype(int); grid = np.zeros(dims); hairs = kind == HAIR
    ijk = np.floor((p[hairs].reshape(-1, 3) - low) / cell).astype(int); np.add.at(grid, tuple(ijk.T), np.repeat(width[hairs], POINTS))
    for _ in range(2):
        for a in range(3): grid = (np.roll(grid, 1, a) + 2 * grid + np.roll(grid, -1, a)) / 4
    thick = np.zeros(p.shape[:2])
    for k in range(1, 6): q = np.clip(np.floor((p + n * k * .0035 - low) / cell).astype(int), 0, dims - 1); thick += grid[tuple(np.moveaxis(q, -1, 0))]
    open_ = np.where(hairs[:, None], np.exp(-thick / max(np.percentile(thick[hairs], 70), 1e-6) * .95), 1); open_ = np.clip(open_ * 1.25, .12, 1)
    byte = lambda a: np.clip(np.round(a), -127, 127).astype(np.int8)
    looks = np.stack([kind, np.where(tone > 1, 255, np.floor(tone * 250)), np.clip(width * 100, 1, 255), np.zeros(len(p))], 1).astype(np.uint8)
    return {"points": np.concatenate([p * PRECISION, along[..., None] * 4000], -1).reshape(-1, 4).round().astype(np.int16), "normals": np.concatenate([byte(n * 127), byte(open_[..., None] * 127)], -1).reshape(-1, 4),
        "looks": np.concatenate([looks, np.concatenate([byte(shift * 10000), np.zeros((len(p), 1), np.int8)], 1).view(np.uint8)], 1).reshape(-1, 4)}
