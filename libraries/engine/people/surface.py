"""Small tools for meshes held in numpy arrays."""
import numpy as np

unit = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-12)
ramp = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def subdivide(faces, points, corners=None):
    """One Catmull-Clark step. `points` may carry any number of columns; `corners` are split without smoothing."""
    n, m = len(points), len(faces)
    a = faces; b = np.roll(faces, -1, 1)
    pair = np.sort(np.stack([a, b], -1).reshape(-1, 2), 1)
    edges, back, uses = np.unique(pair, axis=0, return_inverse=True, return_counts=True)
    back = back.reshape(m, 4); e = len(edges)
    middle = points[faces].mean(1)
    near = np.zeros((e, points.shape[1])); np.add.at(near, back.ravel(), np.repeat(middle, 4, 0))
    mid = points[edges].mean(1)
    rim = uses == 1
    edge = np.where(rim[:, None], mid, (mid * 2 + near) / 4)
    count = np.zeros(n); np.add.at(count, faces.ravel(), 1)
    f = np.zeros_like(points); np.add.at(f, faces.ravel(), np.repeat(middle, 4, 0))
    r = np.zeros_like(points); ends = np.zeros(n)
    for k in (0, 1): np.add.at(r, edges[:, k], mid); np.add.at(ends, edges[:, k], 1)
    q = np.maximum(count, 1)[:, None]
    smooth = (f / q + 2 * r / np.maximum(ends, 1)[:, None] + (q - 3) * points) / q
    border = np.zeros(n, bool); border[edges[rim].ravel()] = True
    along = np.zeros_like(points)
    for k in (0, 1): np.add.at(along, edges[rim][:, k], mid[rim])
    smooth[border] = (along[border] / 2 + points[border]) / 2
    out = np.concatenate([smooth, edge, middle])
    E = n + back; F = n + e + np.arange(m)
    quads = np.stack([np.stack([faces[:, i], E[:, i], F, E[:, i - 1]], 1) for i in range(4)], 1).reshape(-1, 4)
    if corners is None: return quads, out
    c = corners; centre = c.mean(1)
    half = (c + np.roll(c, -1, 1)) / 2
    split = np.stack([np.stack([c[:, i], half[:, i], centre, half[:, i - 1]], 1) for i in range(4)], 1).reshape(-1, 4, c.shape[-1])
    return quads, out, split


def normals(faces, p):
    d = np.cross(p[faces[:, 2 % faces.shape[1]]] - p[faces[:, 0]], p[faces[:, 3 % faces.shape[1]]] - p[faces[:, 1]]) if faces.shape[1] == 4 \
        else np.cross(p[faces[:, 1]] - p[faces[:, 0]], p[faces[:, 2]] - p[faces[:, 0]])
    n = np.zeros_like(p)
    for k in range(faces.shape[1]): np.add.at(n, faces[:, k], d)
    return unit(n)


def links(faces):
    """Both directions of every edge, once."""
    a = np.concatenate([faces[:, i] for i in range(faces.shape[1])]); b = np.concatenate([np.roll(faces, -1, 1)[:, i] for i in range(faces.shape[1])])
    return np.unique(np.concatenate([np.stack([a, b], 1), np.stack([b, a], 1)]), axis=0)


def relax(pairs, x, times=1, share=0.5, hold=None):
    """Pulls each value towards the mean of its neighbours."""
    count = np.bincount(pairs[:, 0], minlength=len(x)).astype(float)
    shape = (-1,) + (1,) * (x.ndim - 1)
    # links() sorts the pairs, so each point's neighbours lie in one run.
    first = np.flatnonzero(np.diff(pairs[:, 0], prepend=-1)); who, near = pairs[first, 0], pairs[:, 1]
    for _ in range(times):
        s = x * 0.0; s[who] = np.add.reduceat(x[near], first, axis=0)
        y = np.where(count.reshape(shape) > 0, x + (s / np.maximum(count, 1).reshape(shape) - x) * share, x)
        x = y if hold is None else np.where(hold.reshape(shape), x, y)
    return x


def compact(faces, *tables):
    """Drops the points no face uses."""
    used, back = np.unique(faces, return_inverse=True)
    return back.reshape(faces.shape), used, *(t[used] for t in tables)


def rim(faces):
    """Edges with a face on one side only, in the direction that face walks them."""
    a = faces.ravel(); b = np.roll(faces, -1, 1).ravel()
    key = np.sort(np.stack([a, b], 1), 1)
    _, back, count = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    only = count[back.ravel()] == 1
    return np.stack([a[only], b[only]], 1)
