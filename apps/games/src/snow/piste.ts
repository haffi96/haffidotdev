/** Ravenhorn: the shape of the run. Physics, drawing and the camera all ask these functions, so the board rides
 * exactly the snow that is seen. Metres, downhill is +Z, and +X is the rider's left when facing down. */
import { clamp, normalize, random, smoothstep, type Vec3 } from "@haffi/engine/math";
import { fbm2, noise2 } from "@haffi/engine/noise";

export const LENGTH = 900;
export const START = -40, END = LENGTH + 130;
export const sides = [-1, 1] as const;

/** Jumps, by where their lips are. The run steepens after each one, so there is a slope to land on. */
export type Kicker = { z: number; x: number; rise: number; run: number; wide: number };
const KICKERS: [z: number, off: number, rise: number, run: number, wide: number][] = [
  [118, 0, 1.15, 8, 3.2], [226, -3.5, 1.5, 9, 3.2], [338, 2.5, 1.9, 10, 3.4], [455, 0, 2.1, 10.5, 3.6], [566, -3, 1.7, 9.5, 3.2], [676, 3, 2.1, 10.5, 3.6], [796, 0, 2.6, 12, 4.2],
];
export const center = (z: number) => 13 * Math.sin(z / 58) + 9 * Math.sin(z / 131 + 1.1) - 9 * Math.sin(1.1);
export const halfWidth = (z: number) => 11.5 + 2.4 * Math.sin(z / 47 + 2) + 1.3 * Math.sin(z / 19);
export const kickers: Kicker[] = KICKERS.map(([z, off, rise, run, wide]) => ({ z, x: center(z) + off, rise, run, wide }));
const swells = [[168, 3], [284, 3], [398, 4], [512, 3], [622, 3], [735, 4]] as const;

const steep = (z: number) => {
  let s = 0.29 + 0.05 * Math.sin(z / 73) + 0.03 * Math.sin(z / 31 + 2);
  for (const k of kickers) s += 0.15 * smoothstep(k.z + 7, k.z + 14, z) * smoothstep(k.z + 36, k.z + 24, z) - 0.07 * smoothstep(k.z - 22, k.z - 12, z) * smoothstep(k.z + 2, k.z - 4, z);
  return s * smoothstep(-34, 10, z) * smoothstep(LENGTH + 95, LENGTH + 10, z) + 0.02;
};
const STEP = 0.5;
const fall = (() => {
  const out = new Float64Array(Math.ceil((END - START) / STEP) + 2);
  for (let i = 1; i < out.length; i++) out[i] = out[i - 1]! - steep(START + (i - 0.5) * STEP) * STEP;
  const zero = out[Math.round(-START / STEP)]!;
  return out.map((y) => y - zero);
})();
/** Height of the middle of the run, before bumps and jumps. */
export const level = (z: number) => {
  const t = clamp((z - START) / STEP, 0, fall.length - 1.001), i = Math.floor(t), u = t - i;
  const a = fall[i]!, b = fall[i + 1]!;
  // Rounded, or a fast board would feel every half metre as a corner.
  const before = fall[Math.max(0, i - 1)]!, after = fall[Math.min(fall.length - 1, i + 2)]!;
  const m = (b - before) / 2, n = (after - a) / 2;
  return (2 * u ** 3 - 3 * u ** 2 + 1) * a + (u ** 3 - 2 * u ** 2 + u) * m + (3 * u ** 2 - 2 * u ** 3) * b + (u ** 3 - u ** 2) * n;
};

/** How the sides climb: a smooth wall to ride up, then the floor of the forest. `d` is measured from the edge of the run. */
const side = (z: number, which: number, d: number) => {
  if (d <= 0) return 0;
  const tall = 2.1 + 1.5 * noise2(z * 0.021 + which * 17.3, which * 3.1), reach = 7.5;
  const t = Math.min(d / reach, 1);
  return tall * t * t * (3 - 2 * t) * 1.25 + Math.max(0, d - reach * 0.75) * 0.24 * smoothstep(reach * 0.75, 24, d) + Math.max(0, d - 20) * 0.22;
};
const jump = (k: Kicker, x: number, z: number) => {
  const s = z - k.z;
  if (s < -k.run || s > 1) return 0;
  const edge = smoothstep(k.wide + 1.5, k.wide, Math.abs(x - k.x));
  return k.rise * (s <= 0 ? ((s + k.run) / k.run) ** 2 : smoothstep(0.9, 0, s)) * edge;
};

/** Height of the snow. */
export function height(x: number, z: number) {
  const off = x - center(z), d = Math.abs(off) - halfWidth(z), far = smoothstep(-5, 5, d);
  let y = level(z) + 0.0035 * off * off * (1 - far) + 0.0035 * halfWidth(z) ** 2 * far + side(z, Math.sign(off), d);
  for (const [at, n] of swells) if (z > at && z < at + n * 13) y += 0.34 * (1 - Math.cos(((z - at) / 13) * Math.PI * 2)) / 2 * smoothstep(0, 5, z - at) * smoothstep(0, 5, at + n * 13 - z) * (1 - far) * 1.5;
  for (const k of kickers) y += jump(k, x, z);
  // Wind leaves low drifts where no machine has been.
  return y + far * (0.32 * fbm2(x * 0.16, z * 0.11, 3) + 0.5 * smoothstep(8, 20, d) * noise2(x * 0.06, z * 0.06));
}
export function normal(x: number, z: number): Vec3 {
  const e = 0.3;
  return normalize([height(x - e, z) - height(x + e, z), 2 * e, height(x, z - e) - height(x, z + e)]);
}
/** 0 where the snow is groomed, 1 where it is deep. */
export const powder = (x: number, z: number) => smoothstep(-3.2, -0.4, Math.abs(x - center(z)) - halfWidth(z) + 0.9 * noise2(x * 0.12, z * 0.08));

/** Pairs of flags, set from side to side between the jumps. */
export type Gate = { z: number; x: number; half: number };
export const gates: Gate[] = [46, 78, 152, 186, 262, 296, 372, 410, 490, 524, 600, 636, 712, 750, 838].map((z, i) => ({ z, x: center(z) + (i % 2 ? -1 : 1) * (halfWidth(z) - 7.2) * 0.8, half: 3.4 }));

/** Trees that can be hit. The forest behind them is only for looks. */
export type Trunk = { x: number; z: number; radius: number; tall: number };
export const trunks: Trunk[] = (() => {
  const roll = random(4021), out: Trunk[] = [];
  for (const which of sides) for (let z = START; z < END; z += 1.9) {
    const at = z + roll() * 1.9, d = 5.5 + roll() ** 1.3 * 11, tall = 5 + 9 * roll() ** 1.4;
    // Glades leave room to ride up the bank.
    if (noise2(at * 0.03 + which * 9, 4.4) < -0.22 && d < 12) continue;
    out.push({ x: center(at) + which * (halfWidth(at) + d), z: at, radius: 0.1 + tall * 0.016, tall });
  }
  return out.sort((a, b) => a.z - b.z);
})();
const rows = new Map<number, Trunk[]>();
for (const t of trunks) rows.set(Math.floor(t.z / 4), [...(rows.get(Math.floor(t.z / 4)) ?? []), t]);
export const trunkNear = (x: number, z: number, room: number) => {
  for (let r = -1; r <= 1; r++) for (const t of rows.get(Math.floor(z / 4) + r) ?? []) if (Math.hypot(t.x - x, t.z - z) < t.radius + room) return t;
  return undefined;
};
