/**
 * The cross-section of a breaking wave, as a table.
 *
 * A row is one phase of breaking (`phase`: below 0 a steepening swell, 0 the lip starts to throw, 1 the lip lands,
 * 2 to 4 the tube collapses into whitewater). A column is a fixed landmark along the sheet, from the flat water in
 * front, up the face, round the lip, and down the back. The sheet can fold over itself, which a height map cannot.
 *
 * The CPU and the GPU evaluate the same table with the same cubic B-spline, so they agree on the shape.
 */
import { clamp, lerp, smoothstep } from "../math.ts";

export const COLUMNS = 112;
export const ROWS = 72;
export const PHASE_MIN = -4;
export const PHASE_MAX = 5;
/** Floats per table cell: z, y, material offset, thickness, sky visibility, sun visibility, foam, chop. */
export const STRIDE = 8;

/** Column indices of the landmarks. */
export const TROUGH = 26;
export const ROOT = 56;
export const TIP = 70;
export const CREST = 84;

export type WaveShape = {
  /** Trough to crest, metres. */
  height: number;
  /** Speed of the wave towards the shore, m/s. */
  celerity: number;
  /** How far the lip throws, as a multiple of height. */
  throwDistance: number;
  /** Sun direction in the cross-section (z towards shore, y up). Need not be normalised. */
  sun: [number, number];
};

type P2 = [number, number];

const keys = (x: number, table: [number, number][]) => {
  if (x <= table[0]![0]) return table[0]![1];
  for (let i = 1; i < table.length; i++) {
    const [b, vb] = table[i]!;
    const [a, va] = table[i - 1]!;
    if (x < b) return lerp(va, vb, smoothstep(a, b, x));
  }
  return table.at(-1)![1];
};

type Pose = { height: number; tilt: number; trough: number; bulge: number; reach: number; lip: number; shift: number };

const poseAt = (phase: number): Pose => ({
  height: keys(phase, [[-4, 0.6], [-2, 0.8], [-0.7, 0.97], [0.2, 1], [1.2, 0.97], [2.4, 0.84], [5, 0.7]]),
  tilt: keys(phase, [[-4, 6], [-2, 34], [-0.9, 74], [0, 112], [0.6, 146], [1.1, 162], [2.4, 166]]),
  trough: keys(phase, [[-4, 2.7], [-2, 1.75], [-0.9, 1.16], [0, 0.92], [0.8, 0.86], [2.4, 0.84]]),
  bulge: keys(phase, [[-4, 0.95], [-2, 0.72], [-0.9, 0.56], [0, 0.52], [1, 0.56], [2.4, 0.5]]),
  reach: clamp(phase, 0, 1.02),
  lip: smoothstep(-0.25, 0.7, phase),
  shift: 0,
});
const bore: Pose = { height: 0.46, tilt: 78, trough: 0.62, bulge: 0.24, reach: 0, lip: 0, shift: 0.62 };

const FAR = 4500;

/** Builds one cross-section and resamples it so that every landmark sits on its own column. */
const section = (pose: Pose, shape: WaveShape): P2[] => {
  const H = shape.height;
  const dip = 0.05 * H * smoothstep(3, 1, pose.trough);
  const tz = pose.trough * H;
  const crestY = pose.height * H;
  const thickness = 0.17 * H * pose.lip;
  const root: P2 = [0, crestY - thickness];
  const a = (pose.tilt * Math.PI) / 180;

  const front: P2[] = [];
  for (let i = 0; i <= 200; i++) {
    const d = FAR * Math.pow(1 - i / 200, 7);
    front.push([tz + d, -dip * Math.exp(-((d / (1.3 * H)) ** 2))]);
  }

  const p1: P2 = [tz - Math.min(0.78 * tz, 0.86 * H), -dip];
  const p2: P2 = [root[0] + pose.bulge * H * Math.cos(a), root[1] - pose.bulge * H * Math.sin(a)];
  const face: P2[] = [];
  for (let i = 1; i <= 160; i++) {
    const t = i / 160;
    const s = 1 - t;
    const w = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t] as const;
    face.push([
      w[0] * tz + w[1] * p1[0] + w[2] * p2[0] + w[3] * root[0],
      w[0] * -dip + w[1] * p1[1] + w[2] * p2[1] + w[3] * root[1],
    ]);
  }

  // The lip is a thinning jet on a ballistic path. Its upper and lower skins offset the centre line.
  const under: P2[] = [];
  const over: P2[] = [];
  if (pose.reach > 0) {
    const y0 = crestY - thickness / 2;
    const rise = 0.14 * H;
    const drop = y0 + rise + 0.06 * H;
    const D = shape.throwDistance * H;
    for (let i = 1; i <= 80; i++) {
      const k = i / 80;
      const q = k * pose.reach;
      const z = D * q;
      const y = y0 + rise * q - drop * q * q;
      const slope = rise - 2 * drop * q;
      const l = Math.hypot(D, slope);
      const half = (thickness / 2) * (0.16 + 0.84 * Math.pow(1 - k, 0.7)) * Math.sqrt(Math.max(0, 1 - k ** 10));
      under.push([z + (slope / l) * half, y - (D / l) * half]);
      over.push([z - (slope / l) * half, y + (D / l) * half]);
    }
  }

  const back: P2[] = [[0, crestY]];
  for (let i = 1; i <= 240; i++) {
    const d = FAR * Math.pow(i / 240, 5);
    const x = d / (2.3 * H);
    back.push([-d, crestY / Math.pow(Math.cosh(x), 1.2)]);
  }

  const line: P2[] = [...front, ...face, ...under, ...over.reverse(), ...back];
  if (pose.shift) for (const p of line) p[0] += pose.shift * H * Math.exp(-((p[0] / (6 * H)) ** 2));

  const arc = [0];
  for (let i = 1; i < line.length; i++)
    arc.push(arc[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  const iTrough = front.length - 1;
  const iTip = iTrough + face.length + under.length;
  const jet = Math.max(0.3 * H, arc[iTip]! - arc[iTrough + face.length]!);
  const marks = [arc[iTrough]!, arc[iTip]! - jet, arc[iTip]!, arc[iTip]! + jet];

  let cursor = 0;
  const at = (s: number): P2 => {
    while (cursor > 0 && arc[cursor]! > s) cursor--;
    while (cursor < arc.length - 2 && arc[cursor + 1]! < s) cursor++;
    const t = (s - arc[cursor]!) / (arc[cursor + 1]! - arc[cursor]! || 1);
    const a = line[cursor]!;
    const b = line[cursor + 1]!;
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
  };
  const out: P2[] = [];
  const step = (marks[1]! - marks[0]!) / (ROOT - TROUGH);
  const stepBack = jet / (CREST - TIP);
  for (let c = 0; c < COLUMNS; c++) {
    if (c < TROUGH) out.push(at(marks[0]! - spread(TROUGH - c, TROUGH, step, marks[0]!)));
    else if (c <= ROOT) out.push(at(lerp(marks[0]!, marks[1]!, (c - TROUGH) / (ROOT - TROUGH))));
    else if (c <= TIP) out.push(at(lerp(marks[1]!, marks[2]!, (c - ROOT) / (TIP - ROOT))));
    else if (c <= CREST) out.push(at(lerp(marks[2]!, marks[3]!, (c - TIP) / (CREST - TIP))));
    else out.push(at(marks[3]! + spread(c - CREST, COLUMNS - 1 - CREST, stepBack, arc.at(-1)! - marks[3]!)));
  }
  return out;
};

/** Distance after n of `count` steps that start at `first` and grow geometrically to cover `total`. */
const spread = (n: number, count: number, first: number, total: number) => {
  let lo = 1.0001;
  let hi = 4;
  for (let i = 0; i < 40; i++) {
    const r = (lo + hi) / 2;
    if ((first * (r ** count - 1)) / (r - 1) < total) lo = r;
    else hi = r;
  }
  return (first * (lo ** n - 1)) / (lo - 1);
};

/** Distance along a ray to the nearest crossing of the sheet, or Infinity. */
const cast = (points: P2[], o: P2, d: P2, skip: number) => {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    if (Math.abs(i - skip) < 2 || i === skip - 1) continue;
    const a = points[i]!;
    const b = points[i + 1]!;
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const det = ex * d[1] - ey * d[0];
    if (Math.abs(det) < 1e-9) continue;
    const ox = a[0] - o[0];
    const oy = a[1] - o[1];
    const t = (ex * oy - ey * ox) / det;
    const s = (d[0] * oy - d[1] * ox) / det;
    if (t > 1e-3 && s >= 0 && s <= 1 && t < best) best = t;
  }
  return best;
};

export const buildProfile = (shape: WaveShape): Float32Array<ArrayBuffer> => {
  const H = shape.height;
  const c = shape.celerity;
  const table = new Float32Array(ROWS * COLUMNS * STRIDE);
  const boreLine = section(bore, shape);
  const sunLength = Math.hypot(...shape.sun);
  const sun: P2 = [shape.sun[0] / sunLength, shape.sun[1] / sunLength];

  for (let r = 0; r < ROWS; r++) {
    const phase = lerp(PHASE_MIN, PHASE_MAX, r / (ROWS - 1));
    const collapse = smoothstep(1.9, 3.5, phase);
    const line = section(poseAt(phase), shape).map((p, i): P2 => [
      lerp(p[0], boreLine[i]![0], collapse),
      lerp(p[1], boreLine[i]![1] * lerp(1, 0.72, smoothstep(3.5, 5, phase)), collapse),
    ]);
    // Water flows up the face as the wave runs under it. `material` is where each parcel lay when the sea was flat.
    let material = line[0]![0];
    for (let i = 0; i < COLUMNS; i++) {
      const p = line[i]!;
      const prev = line[Math.max(0, i - 1)]!;
      const next = line[Math.min(COLUMNS - 1, i + 1)]!;
      if (i > 0) {
        const q = Math.sqrt(Math.max(c * c - 2 * 9.81 * Math.max(0, p[1]), 0.16 * c * c));
        material -= Math.hypot(p[0] - prev[0], p[1] - prev[1]) * lerp(1, c / q, i < TIP ? 1 : 0.4);
      }
      const tx = next[0] - prev[0];
      const ty = next[1] - prev[1];
      const l = Math.hypot(tx, ty) || 1;
      // The outward normal, away from the water.
      const out: P2 = [ty / l, -tx / l];
      const o: P2 = [p[0] + out[0] * 0.02, p[1] + out[1] * 0.02];

      let sky = 0;
      let total = 0;
      for (let k = 0; k < 24; k++) {
        const a = ((k + 0.5) / 24) * Math.PI;
        const d: P2 = [Math.cos(a), Math.sin(a)];
        const facing = d[0] * out[0] + d[1] * out[1];
        if (facing <= 0) continue;
        total += facing;
        if (cast(line, o, d, i) > 14 * H) sky += facing;
      }
      let lit = 0;
      for (let k = -3; k <= 3; k++) {
        const a = Math.atan2(sun[1], sun[0]) + k * 0.05;
        const d: P2 = [Math.cos(a), Math.sin(a)];
        if (d[0] * out[0] + d[1] * out[1] > -0.1 && cast(line, o, d, i) > 14 * H) lit++;
      }
      // Only surfaces turned away from the sun have water between it and them.
      const towardsSun = out[0] * sun[0] + out[1] * sun[1] < 0 ? cast(line, p, sun, i) : Infinity;
      const through = Math.min(cast(line, p, [-out[0], -out[1]], i), towardsSun, 4 * H);

      const tipness = Math.exp(-(((i - TIP) / 3.2) ** 2));
      const outer = smoothstep(TIP - 1, TIP + 3, i) * (1 - smoothstep(CREST, CREST + 9, i));
      const front = smoothstep(TROUGH - 11, TROUGH - 4, i) * (1 - smoothstep(TROUGH + 2, TROUGH + 12, i));
      const landed = smoothstep(0.86, 1.25, phase);
      const wake = smoothstep(CREST - 4, CREST + 4, i) * Math.exp(Math.min(0, p[0]) / 26);
      const all = smoothstep(TROUGH - 9, TROUGH - 5, i) * (1 - smoothstep(CREST + 6, CREST + 14, i));
      const foam = Math.max(
        tipness * smoothstep(0.1, 0.55, phase) * 0.95,
        outer * smoothstep(0.75, 2.3, phase) * 0.72,
        front * landed,
        all * smoothstep(2.1, 3, phase),
        wake * smoothstep(2.2, 3.6, phase) * 0.7,
        smoothstep(TROUGH, ROOT, i) * (1 - smoothstep(ROOT, TIP, i)) * smoothstep(1.3, 2.6, phase) * 0.6,
      );
      const o8 = (r * COLUMNS + i) * STRIDE;
      table[o8] = p[0];
      table[o8 + 1] = p[1];
      table[o8 + 2] = material;
      table[o8 + 3] = through;
      table[o8 + 4] = total > 0 ? sky / total : 1;
      table[o8 + 5] = lit / 7;
      table[o8 + 6] = clamp(foam, 0, 1);
      // Swell fades out on the steep, curved part, where it would tear the lip.
      table[o8 + 7] =
        1 - 0.9 * smoothstep(TROUGH - 7, TROUGH + 5, i) * (1 - smoothstep(CREST, CREST + 9, i)) * smoothstep(-3.5, -0.5, phase);
    }
  }
  return table;
};
