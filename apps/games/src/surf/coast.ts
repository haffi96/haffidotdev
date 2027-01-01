/** The shore behind each break: real land, so that near palms slide across far ridges as the rider runs down the line.
 * It repeats every `LENGTH` metres along the wave and keeps its distance from it. */
import { clamp, lerp, normalize, qAxis, qMul, random, smoothstep, type Quat, type Vec3 } from "@haffi/engine/math";
import { fbm2, noise2, ridges2 } from "@haffi/engine/noise";
import type { ActorContext } from "@haffi/engine/renderer";
import { Ground, landscape, type Palette, type Placement } from "@haffi/engine/world/landscape";
import { lookFor, type BreakName } from "./location.ts";

export const LENGTH = 1800;
/** Metres back from the water's edge at which the ground is measured. */
const ROWS = [-34, -20, -12, -7, -3, 0, 3, 7, 12, 18, 25, 33, 42, 52, 63, 75, 89, 104, 121, 140, 161, 184, 210, 240, 274, 312, 355, 404, 460, 524, 596, 680, 776, 886, 1010];
const STEP = 6;
const roundness = (x: number, at: number, reach: number) => Math.exp(-(((x - at) / reach) ** 2));

type Coast = {
  /** Where the water ends, and height `d` metres inland of it. */
  shore(x: number): number; height(x: number, d: number): number;
  palette: Palette;
  /** Share of plants on soft ground. */
  green: number;
  trees: { models: readonly string[]; count: number; from: number; to: number; size: readonly [number, number]; /** Steepest ground they hold on to. */ steep: number }[];
  /** Rocks standing in the sea: how many, and metres from the shore. */
  stacks: { count: number; out: readonly [number, number]; size: readonly [number, number] };
};

/** Joins the two ends of a stretch without a step. */
const seamless = (f: (x: number, d: number) => number) => (x: number, d = 0) => {
  const at = ((x % LENGTH) + LENGTH) % LENGTH, t = smoothstep(LENGTH - 260, LENGTH, at);
  return t ? lerp(f(at, d), f(at - LENGTH, d), t) : f(at, d);
};

const COASTS: Record<BreakName, Coast> = {
  // Green fluted mountains over a palm beach, with a rocky point down the line.
  bay: {
    shore: seamless((x) => 215 + 60 * noise2(x * 0.0042, 2.2) - 105 * roundness(x, 760, 120) - 70 * roundness(x, 1480, 90)),
    height: seamless((x, d) => {
      const point = Math.max(roundness(x, 760, 130), 0.8 * roundness(x, 1480, 100));
      const beach = -3 + 4.6 * smoothstep(-26, 22, d) + 5 * smoothstep(24, 90, d);
      const flute = ridges2(x * 0.0085 + 4, d * 0.0022 + 1.7, 5);
      const mass = 130 + 190 * (0.5 + noise2(x * 0.0024 + 8, 4.4));
      return beach + smoothstep(70, 560, d) * mass * (0.28 + 1.05 * flute) + smoothstep(400, 1000, d) * 90
        + point * smoothstep(-14, 46, d) * (16 + 46 * ridges2(x * 0.014, d * 0.012, 4)) + fbm2(x * 0.03, d * 0.03, 3) * 9 * smoothstep(20, 120, d);
    }),
    palette: { stone: [0.075, 0.07, 0.068], warm: [0.2, 0.125, 0.075], soil: [0.1, 0.066, 0.036], moss: [0.052, 0.1, 0.022], leaves: [0.4, 0.5, 0.26], mist: 0.5, bounce: [0.14, 0.15, 0.08], wind: 1.6, tide: 1.6, sand: [0.62, 0.46, 0.3] },
    green: 1,
    trees: [
      { models: ["palm"], count: 620, from: 20, to: 92, size: [7, 14], steep: 0.5 },
      { models: ["palm"], count: 260, from: 80, to: 260, size: [9, 15], steep: 0.9 },
      { models: ["shrub"], count: 5200, from: 30, to: 700, size: [4, 11], steep: 1.5 },
    ],
    stacks: { count: 15, out: [6, 70], size: [3, 9] },
  },
  // Pale sea cliffs under pines and dry grass.
  point: {
    shore: seamless((x) => 190 + 55 * noise2(x * 0.005 + 20, 1.3) - 80 * roundness(x, 900, 170)),
    height: seamless((x, d) => {
      const top = 24 + 20 * noise2(x * 0.006 + 3, 7.1) + 34 * roundness(x, 900, 190);
      const t = clamp((d - 7 - 5 * noise2(x * 0.03, 1)) / 17, 0, 1) * 4, k = Math.min(3, Math.floor(t));
      const beds = (k + smoothstep(0, 0.55, t - k)) / 4;
      const gully = smoothstep(0.3, 0.75, noise2(x * 0.012 + 40, 9)) * (1 - smoothstep(60, 260, d));
      return -3 + 3.6 * smoothstep(-26, 5, d) + top * beds * (1 - 0.75 * gully) + fbm2(x * 0.06, d * 0.06, 4) * 4 * smoothstep(4, 20, d)
        + smoothstep(40, 900, d) * (110 + 130 * ridges2(x * 0.0034 + 9, d * 0.0034, 5)) + fbm2(x * 0.012, d * 0.012, 4) * 30 * smoothstep(60, 220, d);
    }),
    palette: { stone: [0.34, 0.27, 0.19], warm: [0.5, 0.35, 0.21], soil: [0.22, 0.16, 0.08], moss: [0.115, 0.125, 0.04], leaves: [0.6, 0.64, 0.44], mist: 0.55, bounce: [0.2, 0.2, 0.18], wind: 1.2, tide: 1.8, sand: [0.66, 0.55, 0.4] },
    green: 0.92,
    trees: [
      { models: ["pine", "pine", "fir"], count: 1500, from: 30, to: 640, size: [8, 17], steep: 0.8 },
      { models: ["shrub"], count: 2600, from: 22, to: 420, size: [1.6, 5], steep: 1.3 },
    ],
    stacks: { count: 20, out: [5, 80], size: [3, 12] },
  },
  // Black walls in rain, far off, with stacks that the swell breaks against.
  outer: {
    shore: seamless((x) => 330 + 90 * noise2(x * 0.0036 + 50, 3.3) - 120 * roundness(x, 1050, 150)),
    height: seamless((x, d) => {
      const top = 62 + 74 * noise2(x * 0.0061 + 70, 1.9) + 84 * ridges2(x * 0.0072 + 11, d * 0.004, 4) + 40 * roundness(x, 1050, 170);
      const edge = 4 + 26 * ridges2(x * 0.017, 3.7, 4), gully = smoothstep(0.15, 0.7, noise2(x * 0.016 + 31, 2.2));
      return -3 + 3 * smoothstep(-26, 2, d) + top * (0.62 * smoothstep(edge, edge + 26, d) + 0.38 * smoothstep(edge + 18, edge + 120, d)) * (1 - 0.6 * gully * (1 - smoothstep(60, 320, d)))
        + smoothstep(90, 900, d) * 260 * ridges2(x * 0.0028 + 30, d * 0.0028, 5) + fbm2(x * 0.05, d * 0.05, 4) * 12 * smoothstep(6, 40, d);
    }),
    palette: { stone: [0.07, 0.072, 0.078], warm: [0.12, 0.1, 0.085], soil: [0.06, 0.05, 0.035], moss: [0.045, 0.062, 0.028], leaves: [0.45, 0.55, 0.44], mist: 0.5, bounce: [0.08, 0.1, 0.12], wind: 2.4, tide: 4, sand: [0.16, 0.155, 0.15] },
    green: 0.8,
    trees: [
      { models: ["fir", "spruce"], count: 800, from: 60, to: 520, size: [9, 18], steep: 0.8 },
      { models: ["shrub"], count: 1200, from: 48, to: 420, size: [2, 5], steep: 1.2 },
    ],
    stacks: { count: 30, out: [20, 190], size: [5, 20] },
  },
};

/** Ground and everything on it for one stretch. */
export function shoreline(name: BreakName) {
  const { shore, height, trees, stacks, green } = COASTS[name];
  const { sun } = lookFor(name);
  const columns = LENGTH / STEP, rows = ROWS.length;
  const ys = new Float32Array((columns + 1) * rows), edge = Float32Array.from({ length: columns + 1 }, (_, i) => shore(i * STEP));
  for (let i = 0; i <= columns; i++) for (let j = 0; j < rows; j++) ys[i * rows + j] = height(i * STEP, ROWS[j]!);
  /** Height from the finished grid, for sunlight. Much cheaper than asking again. */
  const quick = (x: number, z: number) => {
    const i = Math.floor((((x % LENGTH) + LENGTH) % LENGTH) / STEP), d = z - edge[i]!;
    let j = ROWS.findIndex((r) => r > d);
    if (j < 0) j = rows - 1;
    return ys[i * rows + j]!;
  };
  const ground = new Ground((columns + 1) * rows);
  const flat = Math.hypot(sun[0], sun[2]);
  const shaded = (x: number, y: number, z: number) => {
    let shade = 0;
    for (let k = 1; k <= 14; k++) {
      const s = 9 * k ** 1.55;
      shade = Math.max(shade, smoothstep(-2, 10 + s * 0.05, quick(x + (sun[0] / flat) * s, z + (sun[2] / flat) * s) - y - (sun[1] / flat) * s));
    }
    return shade;
  };
  for (let i = 0; i <= columns; i++) for (let j = 0; j < rows; j++) {
    const x = i * STEP, d = ROWS[j]!, z = edge[i]! + d, y = ys[i * rows + j]!;
    const l = i ? i - 1 : columns - 1, r = i < columns ? i + 1 : 1;
    const a = Math.max(0, j - 1), b = Math.min(rows - 1, j + 1);
    const along = (ys[i * rows + b]! - ys[i * rows + a]!) / (ROWS[b]! - ROWS[a]!);
    // Rows follow the shore, so a step along x is also a step inland.
    const across = (ys[r * rows + j]! - ys[l * rows + j]!) / (2 * STEP) - along * (edge[r]! - edge[l]!) / (2 * STEP);
    const n = normalize([-across, 1, -along]);
    const hollow = (ys[l * rows + j]! + ys[r * rows + j]!) / 2 - y;
    // Surf runs up the sand in a broken white line.
    const surf = smoothstep(-22, -10, d) * smoothstep(7, 0, d) * (0.55 + 0.5 * noise2(x * 0.05, d * 0.2));
    const grown = green * smoothstep(13, 30, d + 7 * noise2(x * 0.04, 5));
    ground.point([x, Math.max(y, surf > 0.3 ? 0.7 : -9), z], n, [grown * (1 - 0.35 * smoothstep(0.75, 0.45, n[1])), surf * 1.2, smoothstep(9, 2, d), clamp(1 - hollow * 0.05, 0.4, 1)], shaded(x, y, z));
  }
  const chunk = 25;
  for (let c = 0; c < columns; c += chunk) for (const [from, to] of [[0, 20], [20, rows - 1]] as const) {
    for (let i = c; i < c + chunk; i++) for (let j = from; j < to; j++) {
      const a = i * rows + j;
      ground.quad(a, a + 1, a + rows, a + rows + 1);
    }
    const x = (c + chunk / 2) * STEP, near = ROWS[from]!, deep = ROWS[to]!;
    ground.cut([x, 70, shore(x) + (near + deep) / 2], Math.hypot((chunk * STEP) / 2, (deep - near) / 2, 130) + 40);
  }

  const roll = random(name.length * 71 + 5), out: Placement[] = [];
  const spin = (tilt: number): Quat => qMul(qAxis([roll() - 0.5, 0, roll() - 0.5], (roll() - 0.5) * 2 * tilt), qAxis([0, 1, 0], roll() * 6.283));
  const pick = (list: readonly string[]) => list[Math.floor(roll() * list.length)]!;
  const tone = (): Vec3 => { const v = 0.72 + roll() * 0.5; return [v * (0.85 + roll() * 0.4), v, v * (0.75 + roll() * 0.3)]; };
  for (const t of trees) for (let i = 0; i < t.count; i++) {
    const x = roll() * LENGTH, d = t.from + roll() ** 1.35 * (t.to - t.from), y = height(x, d);
    const slope = Math.hypot(height(x, d + 3) - height(x, d - 3), height(x + 3, d) - height(x - 3, d)) / 6;
    if (slope > t.steep || y < 1.4 || noise2(x * 0.02, d * 0.02) < -0.3) continue;
    out.push({ model: pick(t.models), position: [x, y - 0.3, shore(x) + d], rotation: spin(0.12), scale: lerp(t.size[0], t.size[1], roll()), tint: tone(), shade: shaded(x, y + 4, shore(x) + d) });
  }
  // Boulders where land meets water, then stacks further out.
  for (let i = 0; i < 150; i++) {
    const x = roll() * LENGTH, d = -8 + roll() * 20, size = 1 + roll() ** 3 * 4;
    if (name === "bay" && Math.max(roundness(x, 760, 130), roundness(x, 1480, 100)) < 0.3) continue;
    out.push({ model: pick(["boulder0", "boulder1", "boulder2", "boulder3"]), position: [x, Math.max(height(x, d), -0.5), shore(x) + d], rotation: spin(0.6), scale: size });
  }
  for (let i = 0; i < stacks.count; i++) {
    const x = name === "bay" ? (roll() < 0.65 ? 760 : 1480) + (roll() - 0.5) * 260 : roll() * LENGTH;
    const d = lerp(stacks.out[0], stacks.out[1], roll() ** 1.5), size = lerp(stacks.size[0], stacks.size[1], roll() ** 1.8);
    out.push({ model: pick(["crag0", "crag1", "crag2"]), position: [x, -size * 0.25, shore(x) - d], rotation: spin(0.2), scale: size });
  }
  return { ground, placements: out };
}

export const createCoast = (c: ActorContext, name: BreakName) => {
  const { ground, placements } = shoreline(name);
  return landscape(c, { root: "/scenery", grounds: [ground], placements, palette: COASTS[name].palette, patch: 150, far: 40, card: 150, repeat: LENGTH, casts: false });
};
