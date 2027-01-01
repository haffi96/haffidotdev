"""Paints values carried by a mesh into its texture, and reads and writes pictures. Rows run from the top."""
import numpy as np
import OpenImageIO as oiio


def picture(path):
    """A picture as floats between 0 and 1, height by width by channels."""
    return np.clip(np.asarray(oiio.ImageBuf(str(path)).get_pixels(oiio.FLOAT)), 0, 1)


def save(path, pixels, compression):
    h, w, c = pixels.shape
    spec = oiio.ImageSpec(w, h, c, oiio.UINT8); spec.attribute("compression", compression); spec.attribute("oiio:ColorSpace", "sRGB")
    buf = oiio.ImageBuf(spec); buf.set_pixels(oiio.ROI(), np.ascontiguousarray(pixels.astype(np.float32)))
    if not buf.write(str(path)): raise RuntimeError(buf.geterror())


def sample(image, uv):
    """Bilinear lookup, v upwards."""
    h, w = image.shape[:2]
    x = np.clip(uv[..., 0] * w - 0.5, 0, w - 1.001); y = np.clip((1 - uv[..., 1]) * h - 0.5, 0, h - 1.001)
    i, j = x.astype(int), y.astype(int); a, b = (x - i)[..., None], (y - j)[..., None]
    return (image[j, i] * (1 - a) + image[j, i + 1] * a) * (1 - b) + (image[j + 1, i] * (1 - a) + image[j + 1, i + 1] * a) * b


def raster(uv, values, size, into=None, mask=None):
    """Fills each triangle of `uv` (n, 3, 2, v upwards) with its corner `values` (n, 3, c)."""
    out = np.zeros((size, size, values.shape[2]), np.float32) if into is None else into
    hit = np.zeros((size, size), bool) if mask is None else mask
    p = np.stack([uv[..., 0] * size, (1 - uv[..., 1]) * size], -1)
    low = np.floor(p.min(1) - 0.5).astype(int); span = np.ceil(p.max(1) + 0.5).astype(int) - low
    wide = span.max(1)
    e1, e2 = p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]
    area = e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]
    good = np.abs(area) > 1e-9
    limit = 4
    while True:
        pick = np.flatnonzero(good & (wide <= limit) & (wide > limit // 2 if limit > 4 else True))
        for part in np.array_split(pick, max(1, len(pick) * limit * limit // 4_000_000)):
            if not len(part): continue
            gy, gx = np.mgrid[0:limit, 0:limit]
            x = low[part, 0][:, None] + gx.ravel(); y = low[part, 1][:, None] + gy.ravel()
            dx, dy = x + 0.5 - p[part, 0, 0][:, None], y + 0.5 - p[part, 0, 1][:, None]
            a = area[part][:, None]
            b = (dx * e2[part, 1][:, None] - dy * e2[part, 0][:, None]) / a; c = (e1[part, 0][:, None] * dy - e1[part, 1][:, None] * dx) / a
            # A little past the edge, so neighbours leave no gaps between them.
            slack = 0.7 / np.sqrt(np.abs(a))
            inside = (b >= -slack) & (c >= -slack) & (b + c <= 1 + slack) & (x >= 0) & (y >= 0) & (x < size) & (y < size)
            t, k = np.nonzero(inside)
            bb, cc = np.clip(b[t, k], 0, 1)[:, None], np.clip(c[t, k], 0, 1)[:, None]
            v = values[part[t]]
            out[y[t, k], x[t, k]] = v[:, 0] * (1 - bb - cc) + v[:, 1] * bb + v[:, 2] * cc; hit[y[t, k], x[t, k]] = True
        if limit >= wide.max(): return out, hit
        limit *= 2


def bleed(image, mask):
    """Spreads the edge of every island outwards, so that smaller mipmaps never mix in the background."""
    levels = [(image * mask[..., None], mask.astype(np.float32))]
    while levels[-1][1].shape[0] > 1:
        a, m = levels[-1]; h = a.shape[0] // 2
        s = a.reshape(h, 2, h, 2, -1).sum((1, 3)); k = m.reshape(h, 2, h, 2).sum((1, 3))
        levels.append((s / np.maximum(k, 1e-6)[..., None] * (k > 0)[..., None], (k > 0).astype(np.float32)))
    full = levels[-1][0]
    for a, m in reversed(levels[:-1]):
        up = np.repeat(np.repeat(full, 2, 0), 2, 1); full = np.where(m[..., None] > 0, a, up)
    return full


def blur(image, mask, radius):
    """A soft mean over the same island's neighbours."""
    m = mask.astype(np.float32)[..., None]; a = image * m
    def box(x, r):
        for axis in (0, 1):
            c = np.cumsum(np.pad(x, [(r + 1, r) if k == axis else (0, 0) for k in range(x.ndim)]), axis=axis, dtype=np.float64)
            n = x.shape[axis]; x = (np.take(c, np.arange(n) + 2 * r + 1, axis) - np.take(c, np.arange(n), axis)).astype(np.float32) / (2 * r + 1)
        return x
    for _ in range(2): a, m = box(a, radius), box(m, radius)
    return a / np.maximum(m, 1e-4)


def emboss(position, normal, height, mask):
    """Tilts normals by the slope of a height map, in metres, using where each pixel lies on the surface."""
    def step(x, axis): return (np.roll(x, -1, axis) - np.roll(x, 1, axis)) / 2
    sound = mask & np.roll(mask, 1, 0) & np.roll(mask, -1, 0) & np.roll(mask, 1, 1) & np.roll(mask, -1, 1)
    du, dv = step(position, 1), step(position, 0); hu, hv = step(height, 1)[..., None], step(height, 0)[..., None]
    a, b = np.cross(dv, normal), np.cross(normal, du)
    det = (du * a).sum(-1, keepdims=True)
    grad = (hu * a + hv * b) / np.where(np.abs(det) < 1e-12, 1e-12, det)
    steep = np.linalg.norm(grad, axis=-1, keepdims=True); grad *= np.minimum(1, 0.8 / np.maximum(steep, 1e-6))
    out = normal - grad * sound[..., None]
    return out / np.maximum(np.linalg.norm(out, axis=-1, keepdims=True), 1e-9)
