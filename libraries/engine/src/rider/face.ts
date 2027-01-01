/** A face built from measured outlines: how wide and how deep the head is at every height, then the features laid over it. */
import { clamp, lerp, smoothstep, type Vec3 } from "../math.ts";
import type { Character } from "./cast.ts";
import { EYE, EYE_RADIUS, LID, lids, lips, MOUTH } from "./landmarks.ts";
import { cone, ellipsoid, type Solid } from "./sdf.ts";

/** A smooth curve through rows of [height, value], read from a table. */
const curve = (rows: [number, number][]) => {
  const LOW = 1.48;
  const STEP = 0.0005;
  const at = (y: number) => {
    let i = 0;
    while (i < rows.length - 2 && rows[i + 1]![0] > y) i++;
    const [a, b, c, d] = [rows[Math.max(0, i - 1)]!, rows[i]!, rows[i + 1]!, rows[Math.min(rows.length - 1, i + 2)]!];
    const h = c[0] - b[0];
    const t = clamp((y - b[0]) / h, 0, 1);
    const mb = a === b ? (c[1] - b[1]) / h : (c[1] - a[1]) / (c[0] - a[0]);
    const mc = c === d ? (c[1] - b[1]) / h : (d[1] - b[1]) / (d[0] - b[0]);
    return (2 * t ** 3 - 3 * t * t + 1) * b[1] + (t ** 3 - 2 * t * t + t) * h * mb + (3 * t * t - 2 * t ** 3) * c[1] + (t ** 3 - t * t) * h * mc;
  };
  const table = Float32Array.from({ length: 560 }, (_, i) => at(LOW + i * STEP));
  return (y: number) => {
    const q = clamp((y - LOW) / STEP, 0, table.length - 1.001);
    const i = Math.floor(q);
    return lerp(table[i]!, table[i + 1]!, q - i);
  };
};

const smax = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0);
  return Math.max(a, b) + (h * h) / (4 * k);
};
/** A soft rise around a point of the face, 1 in the middle. */
const near = (x: number, y: number, cx: number, cy: number, sx: number, sy: number) => {
  const q = ((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2;
  return q > 9 ? 0 : Math.exp(-q);
};

export const sculptFace = (s: Solid, { face: f, figure }: Character) => {
  const man = figure === "man";
  const m = man ? 1 : 0;
  /** Half width of the head, seen from the front. */
  const wide = curve([
    [1.72, 0.045], [1.7, 0.0615], [1.68, 0.0695], [1.66, 0.0722], [1.64, 0.0724], [1.62, 0.0712], [1.6, 0.0688 + 0.0008 * m],
    [1.58, lerp(0.0688, f.jaw, 0.36)], [1.562, lerp(0.0688, f.jaw, 0.72)], [1.545, f.jaw], [1.532, lerp(f.chin, f.jaw, 0.74)],
    [1.52, lerp(f.chin, f.jaw, 0.4)], [1.511, f.chin], [1.505, f.chin * 0.78], [1.499, 0.008],
  ]);
  /** The profile down the middle, without the nose and the lips. */
  const deep = curve([
    [1.72, 0.045], [1.705, 0.0655], [1.69, 0.0775 - 0.001 * m], [1.67, 0.0862 - 0.0012 * m], [1.652, 0.0895], [1.6405, 0.0898 + 0.0022 * m],
    [1.625, 0.0862 + 0.0006 * m], [1.6, 0.0862], [1.5735, 0.0888], [1.56, 0.0908], [1.55, 0.0905], [1.5345, 0.0848],
    [1.521, 0.0882 + 0.0022 * m], [1.511, 0.0845 + 0.0022 * m], [1.505, 0.076], [1.499, 0.052],
  ]);
  /** 2 is an oval cross-section, more is squarer. */
  const square = curve([[1.72, 2.1], [1.66, 2.3], [1.62, 2.12], [1.58, 2.02], [1.545, 2.05 + 0.12 * m], [1.52, 2.1 + 0.25 * m], [1.499, 2.2]]);

  const relief = (x: number, y: number) => {
    let d = 0;
    // Temple, brow bone, and the flat between the brows.
    d -= 0.0025 * near(x, y, 0.064, 1.652, 0.016, 0.02);
    d += 0.0026 * f.brow * near(x, y, 0.028, 1.6395, 0.017, 0.0075);
    d += 0.0012 * near(x, y, 0.024, 1.677, 0.018, 0.013);
    // The socket: deepest by the nose and under the brow, running out into the cheek.
    d -= 0.0066 * near(x, y, 0.0198, 1.622, 0.0085, 0.0095);
    d -= 0.0034 * near(x, y, 0.036, 1.6265, 0.018, 0.006);
    d -= 0.0022 * near(x, y, 0.026, 1.6055, 0.013, 0.0062);
    // Cheek bone, the fuller cheek in front of it, and the hollow under both.
    d += 0.0034 * f.cheek * near(x, y, 0.0505, 1.5985, 0.0145, 0.0095);
    d += 0.0026 * f.cheek * near(x, y, 0.036, 1.5885, 0.0145, 0.0125);
    d -= (0.0022 + 0.0014 * m) * near(x, y, 0.0505, 1.5665, 0.013, 0.0155);
    // From the wing of the nose to the corner of the mouth.
    d -= 0.0011 * near(x, y, 0.0215 + (1.576 - y) * 0.42, y, 0.0032, 1) * smoothstep(1.553, 1.563, y) * smoothstep(1.5835, 1.576, y);
    // Beside the mouth, under the lower lip, and the ball of the chin.
    d -= 0.0016 * near(x, y, 0.0275, 1.5495, 0.006, 0.0085);
    d -= 0.0012 * near(x, y, 0.0165, 1.5355, 0.0095, 0.0055);
    d += 0.0016 * near(x, y, 0.0075 * m, 1.5195, 0.0115 + 0.002 * m, 0.0085);
    if (man) d += 0.0012 * near(x, y, 0.047, 1.5485, 0.012, 0.011);
    // The groove from the nose to the lip, with a ridge on each side.
    const groove = smoothstep(1.557, 1.5615, y) * smoothstep(1.5745, 1.567, y);
    d += groove * (0.0003 * Math.exp(-(((x - 0.0048) / 0.0021) ** 2)) - 0.0007 * Math.exp(-((x / 0.0034) ** 2)));
    // Lips: each rolls out from the parting line and ends in a soft edge.
    const q = Math.abs(x) / MOUTH.half;
    if (q < 1.12) {
      const l = lips(Math.min(Math.abs(x), MOUTH.half * 0.999), f.lips);
      const body = Math.sqrt(Math.max(0, 1 - q * q));
      const roll = (u: number, full: number) => (u < 0 || u > 1.25 ? 0 : u < full ? Math.sqrt(Math.max(0, 1 - ((full - u) / full) ** 2 * 0.98)) : Math.max(0, 1 - ((u - full) / (1.14 - full)) ** 2));
      const up = (y - l.part) / Math.max(l.top - l.part, 0.0012);
      const low = (l.part - y) / Math.max(l.part - l.low, 0.0012);
      d += roll(up, 0.42) * 0.0031 * body * Math.sqrt(f.lips) + roll(low, 0.46) * 0.0037 * body ** 0.8 * Math.sqrt(f.lips);
      d -= 0.0009 * Math.exp(-(((y - l.part) / 0.0008) ** 2)) * smoothstep(1.1, 0.85, q);
    }
    return d;
  };

  const jawline = (y: number, z: number) => (y - (man ? 1.5425 : 1.5465)) * -0.835 - z * 0.55;
  s.add("head", 0.02, ellipsoid([0, 1.65, -0.012], [0.0752, 0.087, 0.095]));
  s.add("head", 0.012, (x, high, z) => {
    // A shorter chin on the woman.
    const y = man || high > 1.545 ? high : 1.545 - (1.545 - high) * 1.09;
    const ax = Math.abs(x);
    const w = wide(y);
    const d = z > 0 ? deep(y) : 0.05;
    const p = square(y);
    const g = ((ax / w) ** p + (Math.abs(z) / d) ** p) ** (1 / p);
    const r = Math.hypot(ax, z);
    let e = g < 1e-3 ? -Math.min(w, d) : r * (1 - 1 / g);
    if (z > 0 && Math.abs(e) < 0.03) e -= relief(ax, y) * smoothstep(0.012, 0.036, z);
    e = smax(e, jawline(y, z), man ? 0.009 : 0.012);
    return smax(e, Math.max(1.499 - y, y - 1.71), 0.004);
  });

  // Nose: a narrow bridge that widens into the tip, wings that tuck in behind it, and the wall between the nostrils.
  const n = f.nose;
  const lift = man ? 0 : 0.0012;
  const tip: Vec3 = [0, 1.5835 + lift, 0.1035 + 0.0015 * m];
  s.add("head", 0.014, cone([0, 1.6285, 0.0812 + 0.0012 * m], [0, 1.6, 0.0885 + 0.0012 * m], 0.0066 * n, 0.0084 * n));
  s.add("head", 0.009, cone([0, 1.6, 0.0885 + 0.0012 * m], [0, 1.5835 + lift, 0.0935], 0.0084 * n, 0.0104 * n));
  s.add("head", 0.007, cone([0, 1.6215, 0.0868 + 0.0014 * m], [0, tip[1] + 0.003, tip[2] - 0.001], 0.0042 * n, 0.0058 * n));
  s.add("head", 0.006, ellipsoid(tip, [0.0078 * n, 0.0068 * n, 0.007]));
  s.add("head", 0.005, cone([0, tip[1] - 0.0035, tip[2] - 0.0005], [0, 1.5745, 0.0905], 0.0031 * n, 0.0035 * n));
  for (const k of [1, -1]) {
    const p = (x: number, y: number, z: number): Vec3 => [x * k, y, z];
    s.add("head", 0.0062, ellipsoid(p(0.0103 * f.wings, 1.5805 + lift * 0.6, 0.0928), [0.0046 * f.wings, 0.0058, 0.0084]));
    s.carve(0.0028, cone(p(0.0172 * f.wings, 1.587, 0.0915), p(0.0178 * f.wings, 1.578, 0.0865), 0.0007, 0.0008));
    s.carve(0.0016, ellipsoid(p(0.0062 * f.wings, 1.5735 + lift * 0.6, 0.0958), [0.0029 * f.wings, 0.0038, 0.0052]));
  }

  // Lids wrapped over the eyeball, with the opening cut out. The fold above it is painted.
  for (const k of [1, -1]) {
    const e: Vec3 = [EYE[0] * k, EYE[1], EYE[2]];
    const lid = EYE_RADIUS + 0.0017;
    s.add("head", 0.0075, ellipsoid(e, [lid, lid, lid]));
    s.carve(0.0008, (x, y, z) => {
      const q = lids((x - e[0]) * k);
      const ball = Math.sqrt(Math.max(0, EYE_RADIUS ** 2 - (x - e[0]) ** 2 - (y - e[1]) ** 2)) - 0.0024;
      // The corners are filled with flesh instead of running down beside the eyeball.
      return Math.max(y - e[1] - q.top, q.low - (y - e[1]), (Math.abs(x - e[0]) - LID.half) * 0.7, e[2] + Math.max(ball, lerp(0.0082, 0.0128, smoothstep(0.0112, 0.0146, (e[0] - x) * k))) - z);
    });
  }
};
