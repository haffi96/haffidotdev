/** The breaking wave as physics sees it: evaluate the sheet, find its nearest point, and ask how the water moves. */
import { cross, dot, normalize, clamp, type Vec3 } from "../math.ts";
import { buildProfile, COLUMNS, PHASE_MAX, PHASE_MIN, ROWS, STRIDE, type WaveShape } from "./profile.ts";

export type BreakerOptions = WaveShape & {
  /** Speed at which the break runs along the crest, m/s. */
  peel: number;
  /** Metres of crest per unit of phase. */
  phaseLength: number;
};

/** One point on the sheet. Reused between calls so that play allocates nothing. */
export type SurfacePoint = {
  /** Column, along the cross-section. */
  u: number;
  phase: number;
  /** Across-wave texture coordinate of the water parcel before folding. */
  material: number;
  position: Vec3;
  normal: Vec3;
  /** Unit direction up the face, towards the lip. */
  up: Vec3;
  /** Water velocity in the wave's own frame. */
  flow: Vec3;
  foam: number;
  /** Share of the sky, and of the sun, that reaches this point past the wave. */
  sky: number;
  sun: number;
  /** Metres of water per column, up the face. */
  stretch: number;
};

export const surfacePoint = (): SurfacePoint => ({
  u: 40, phase: 0, material: 0, position: [0, 0, 0], normal: [0, 1, 0], up: [0, 0, -1], flow: [0, 0, 0], foam: 0, sky: 1, sun: 1, stretch: 1,
});

/** Swell on top of the wave: wave number along the crest, wave number across it, amplitude (m), angular speed. */
export const SWELL: readonly [number, number, number, number][] = [
  [0.031, 0.14, 0.11, 1.18],
  [-0.09, 0.21, 0.075, 1.5],
  [0.24, 0.17, 0.05, 1.7],
  [-0.33, 0.42, 0.03, 2.3],
  [0.62, 0.35, 0.018, 2.65],
];
/** Raggedness of the breaking front: wave number, phase amplitude, offset. */
export const RAGGED: readonly [number, number, number][] = [
  [0.21, 0.13, 0.4],
  [0.57, 0.055, 2.1],
  [1.43, 0.022, 4.4],
];
/** The wave loses height far from the break, over this many metres. */
export const SHOULDER = 170;

const GRAVITY = 9.81;

export class Breaker {
  readonly options: BreakerOptions;
  #original: BreakerOptions;
  #base: Float32Array<ArrayBuffer>;
  #origin = 0;
  readonly table: Float32Array<ArrayBuffer>;
  /** Where the lip starts to throw, along the crest. */
  front = 0;
  time = 0;
  /** Scratch: value, d/du and d/dphase for z, y, material, ..., foam, chop. */
  #v = new Float64Array(STRIDE * 3);
  #w = new Float64Array(16);

  constructor(options: BreakerOptions) {
    this.#original = options;
    this.options = { ...options };
    this.#base = buildProfile(options);
    this.table = this.#base.slice();
  }

  /** Reuse the baked shape and visibility for a geometrically similar
   * wave. Lengths scale linearly, velocities with the square root. */
  fit(height = this.#original.height, front?: number) {
    const base = this.#original;
    const ratio = height / base.height;
    this.options.height = height;
    this.options.celerity = base.celerity * Math.sqrt(ratio);
    this.options.peel = base.peel * Math.sqrt(ratio);
    this.options.phaseLength = base.phaseLength * ratio;
    for (let i = 0; i < this.table.length; i += STRIDE) {
      for (let k = i; k < i + 4; k++) this.table[k] = this.#base[k]! * ratio;
    }
    this.#origin = front === undefined ? 0 : front - this.time * this.options.peel;
    this.setTime(this.time);
  }

  setTime(time: number) {
    this.time = time;
    this.front = this.#origin + time * this.options.peel;
  }

  phaseAt(x: number) {
    let p = (this.front - x) / this.options.phaseLength;
    for (const [k, a, o] of RAGGED) p += a * Math.sin(k * x + o);
    return p;
  }

  #phaseSlope(x: number) {
    let p = -1 / this.options.phaseLength;
    for (const [k, a, o] of RAGGED) p += a * k * Math.cos(k * x + o);
    return p;
  }

  #sample(u: number, phase: number) {
    const v = this.#v;
    const w = this.#w;
    v.fill(0);
    const fr = clamp((phase - PHASE_MIN) / (PHASE_MAX - PHASE_MIN), 0, 1) * (ROWS - 1);
    const fu = clamp(u, 0, COLUMNS - 1);
    const r0 = Math.min(Math.floor(fr), ROWS - 2);
    const c0 = Math.min(Math.floor(fu), COLUMNS - 2);
    spline(fr - r0, w, 0);
    spline(fu - c0, w, 8);
    const inside = phase > PHASE_MIN && phase < PHASE_MAX ? (ROWS - 1) / (PHASE_MAX - PHASE_MIN) : 0;
    for (let i = 0; i < 4; i++) {
      const row = clamp(r0 + i - 1, 0, ROWS - 1);
      for (let j = 0; j < 4; j++) {
        const at = (row * COLUMNS + clamp(c0 + j - 1, 0, COLUMNS - 1)) * STRIDE;
        const a = w[i]! * w[8 + j]!;
        const du = w[i]! * w[12 + j]!;
        const dp = w[4 + i]! * w[8 + j]! * inside;
        for (let k = 0; k < STRIDE; k++) {
          const t = this.table[at + k]!;
          v[k]! += a * t;
          v[STRIDE + k]! += du * t;
          v[STRIDE * 2 + k]! += dp * t;
        }
      }
    }
    return v;
  }

  /** The sheet at column `u` and distance `x` along the crest. */
  evaluate(x: number, u: number, out: SurfacePoint): SurfacePoint {
    const phase = this.phaseAt(x);
    const v = this.#sample(u, phase);
    const slope = this.#phaseSlope(x);
    const away = (this.front - x) / SHOULDER;
    const amp = 1 / (1 + away * away);
    const ampX = ((2 * away) / SHOULDER) * amp * amp;

    const chop = v[7]!;
    const m = v[2]! + this.options.celerity * this.time;
    let h = 0;
    let hx = 0;
    let hm = 0;
    let ht = 0;
    for (const [kx, km, a, w] of SWELL) {
      const s = kx * x + km * m - w * this.time;
      h += a * Math.sin(s);
      const tilt = a * Math.cos(s);
      hx += kx * tilt;
      hm += km * tilt;
      ht -= w * tilt;
    }
    const y = v[1]! * amp + h * chop;
    const mu = v[STRIDE + 2]!;
    const mp = v[STRIDE * 2 + 2]! * slope;
    const tu: Vec3 = [0, v[STRIDE + 1]! * amp + hm * mu * chop + h * v[STRIDE + 7]!, v[STRIDE]!];
    const tx: Vec3 = [
      1,
      v[STRIDE * 2 + 1]! * slope * amp + v[1]! * ampX + (hx + hm * mp) * chop + h * v[STRIDE * 2 + 7]! * slope,
      v[STRIDE * 2]! * slope,
    ];
    const n = normalize(cross(tx, tu));
    out.u = u;
    out.phase = phase;
    out.material = m;
    out.position[0] = x;
    out.position[1] = y;
    out.position[2] = v[0]!;
    out.normal = n;
    const l = Math.hypot(tu[1], tu[2]) || 1;
    out.up = [0, tu[1] / l, tu[2] / l];
    const c = this.options.celerity;
    const q = Math.sqrt(Math.max(c * c - 2 * GRAVITY * Math.max(0, y), 0.16 * c * c));
    // At fixed x and u, differentiate the moving profile and swell. Only the normal
    // component carries the surface itself. Water also runs tangentially up the face.
    const { peel, phaseLength } = this.options;
    const rate = peel / phaseLength;
    const dm = c + v[STRIDE * 2 + 2]! * rate;
    const dy = v[STRIDE * 2 + 1]! * rate * amp - v[1]! * peel * ampX
      + (ht + hm * dm) * chop + h * v[STRIDE * 2 + 7]! * rate;
    const dz = v[STRIDE * 2]! * rate;
    const lift = dy * n[1] + dz * n[2];
    out.flow = [n[0] * lift, out.up[1] * q + n[1] * lift, out.up[2] * q + n[2] * lift];
    out.foam = v[6]!;
    out.sky = v[4]!;
    out.sun = v[5]!;
    out.stretch = l;
    return out;
  }

  /** The nearest point on the sheet to `p`, searching from `out.u`. */
  nearest(p: Vec3, out: SurfacePoint): SurfacePoint {
    let x = p[0];
    let u = out.u;
    for (let i = 0; i < 7; i++) {
      this.evaluate(x, u, out);
      const v = this.#v;
      const slope = this.#phaseSlope(x);
      const tu: Vec3 = [0, v[STRIDE + 1]!, v[STRIDE]!];
      const tx: Vec3 = [1, v[STRIDE * 2 + 1]! * slope, v[STRIDE * 2]! * slope];
      const d: Vec3 = [p[0] - out.position[0], p[1] - out.position[1], p[2] - out.position[2]];
      const uu = dot(tu, tu) + 1e-6;
      const xx = dot(tx, tx);
      const xu = dot(tx, tu);
      const det = uu * xx - xu * xu;
      const a = dot(d, tu);
      const b = dot(d, tx);
      const du = clamp((a * xx - b * xu) / det, -3, 3);
      const dx = clamp((b * uu - a * xu) / det, -1, 1);
      u = clamp(u + du, 1, COLUMNS - 2);
      x += dx;
      if (Math.abs(du) < 1e-4 && Math.abs(dx) < 1e-4) break;
    }
    return this.evaluate(x, u, out);
  }
}

/** Uniform cubic B-spline weights at `o`, and their derivatives at `o + 4`. */
const spline = (t: number, w: Float64Array, o: number) => {
  const s = 1 - t;
  w[o] = (s * s * s) / 6;
  w[o + 1] = (3 * t * t * t - 6 * t * t + 4) / 6;
  w[o + 2] = (3 * s * s * s - 6 * s * s + 4) / 6;
  w[o + 3] = (t * t * t) / 6;
  w[o + 4] = (-s * s) / 2;
  w[o + 5] = (3 * t * t - 4 * t) / 2;
  w[o + 6] = (-3 * s * s + 4 * s) / 2;
  w[o + 7] = (t * t) / 2;
};
