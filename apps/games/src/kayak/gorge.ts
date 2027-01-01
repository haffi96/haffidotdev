/** Cascade Gorge: the land, what stands on it, and the map that the water is drawn from. All of it
 * comes from the course's own functions, so the banks are where the hull meets them. */
import { add, clamp, cross, lerp, normalize, qAxis, qMul, random, smoothstep, sub, type Quat, type Vec3 } from "@haffi/engine/math";
import { fbm2, noise2, ridges2 } from "@haffi/engine/noise";
import { Ground, type Placement } from "@haffi/engine/world/landscape";
import { bedHeight, center, current, depth, drops, gates, halfWidth, LENGTH, level, rapid, rocks } from "./course.ts";

export const START = -60;
export const END = LENGTH + 150;
const sides = [-1, 1] as const;
export const cascades = [26, 113, 202, 305, 399, 466].map((z, i) => ({ z, side: i % 2 ? -1 : 1, height: 8 + (i * 37) % 7 }));

/** How sheer the bank is, 0 to 1. Every ledge squeezes between walls. */
export function sheer(z: number, side: number) {
  let c = smoothstep(-0.16, 0.2, noise2(z * 0.021 + side * 31.7, side * 5.3));
  for (const drop of drops) c = Math.max(c, smoothstep(26, 9, Math.abs(z - drop.z - 3)));
  for (const fall of cascades) if (fall.side === side) c = Math.max(c, smoothstep(13, 6, Math.abs(z - fall.z)));
  return c;
}
const wall = (z: number, side: number) => {
  const c = sheer(z, side);
  return { c, foot: 0.7 + (1 - c) * 2.4 + 1.1 * noise2(z * 0.11, side * 9.1), run: lerp(10, 2.4, c),
    top: lerp(1.4, 9 + 6 * noise2(z * 0.034, side * 3.7), c) };
};

/** Height of the land above the river, `d` metres back from the water's edge. */
export function bank(z: number, side: number, d: number) {
  if (d < 0) return d * 0.9;
  const { c, foot, run, top } = wall(z, side);
  const t = clamp((d - foot) / run, 0, 1);
  // Cliffs climb in beds of uneven thickness.
  const beds = 3, s = t * beds, k = Math.min(Math.floor(s), beds - 1);
  const step = (k + smoothstep(0, 0.5, s - k)) / beds;
  const x = center(z) + side * (halfWidth(z) + d);
  const rough = fbm2(x * 0.21, z * 0.21, 4) * lerp(0.25, 1.9, smoothstep(0.5, 9, d)) + fbm2(x * 0.045 + 9, z * 0.045, 3) * smoothstep(4, 30, d) * 7;
  // A wall at the water is no wall further up: behind it the valley side climbs evenly.
  const climb = lerp(c, 0.45, smoothstep(6, 34, d)), rise = top * lerp(1, 0.6, smoothstep(12, 60, d));
  return 0.16 * Math.min(d, foot + 1) + rise * lerp(t, step, c) + Math.max(0, d - foot - run * 0.8) * (0.26 + 0.34 * climb) + rough;
}
const shore = (z: number, side: number, d: number): Vec3 => [center(z) + side * (halfWidth(z) + d), level(z) + bank(z, side, d), z];

/** The valley beyond: a true-size range, so that near ridges slide across far ones. */
function range(x: number, z: number) {
  const along = clamp(z, START, END);
  const off = Math.max(Math.abs(x - center(along)), (z - END - 40) * 0.62, (START - 60 - z) * 0.9);
  const up = smoothstep(70, 620, off);
  const crest = ridges2(x * 0.00175 + 3.1, z * 0.00175 + 8.2, 7);
  const h = Math.max(0, off - 60) * 0.34 - 6 + up * crest * 560 + fbm2(x * 0.012, z * 0.012, 4) * 34 * smoothstep(60, 200, off);
  // It takes over from the gorge's own rim at the same height.
  const rim = bank(along, x < center(along) ? -1 : 1, clamp(off - halfWidth(along), 20, 80));
  return level(along) - Math.max(0, z - END) * 0.02 + lerp(rim, h, smoothstep(80, 250, off));
}

export function terrain(): Ground[] {
  const across = [-2.4, -1.2, -0.45, 0, 0.4, 0.8, 1.25, 1.75, 2.3, 2.9, 3.6, 4.4, 5.3, 6.3, 7.4, 8.7, 10.2, 12, 14, 16.5, 19.5, 23, 27, 32, 38, 46, 56, 68, 82];
  const step = 0.75, rows = Math.ceil((END - START) / step), piece = 32;
  const near = new Ground((rows + 1) * across.length * 2);
  for (const side of sides) {
    const first = side < 0 ? 0 : (rows + 1) * across.length;
    const all: Vec3[] = [];
    for (let j = 0; j <= rows; j++) for (const d of across) all.push(shore(START + j * step, side, d));
    const n = across.length;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i < n; i++) {
        const at = (r: number, c: number) => all[clamp(r, 0, rows) * n + clamp(c, 0, n - 1)]!;
        let up = normalize(cross(sub(at(j + 1, i), at(j - 1, i)), sub(at(j, i + 1), at(j, i - 1))));
        if (up[1] < 0) up = [-up[0], -up[1], -up[2]];
        const z = START + j * step, d = across[i]!, { c, foot, run } = wall(z, side);
        // Roots hold the ground above the flood line. Below it lies bare gravel.
        const grown = smoothstep(0.9, 2.6, d) * (1 - c * smoothstep(foot + run + 1, foot + run * 0.5, d));
        const shade = lerp(1, 0.55, c * smoothstep(foot + run * 0.5, foot, d) * smoothstep(-1, foot, d));
        near.point(all[j * n + i]!, up, [grown, 0, 0, shade]);
      }
    }
    for (let j = 0; j < rows; j += piece) {
      for (let r = j; r < Math.min(j + piece, rows); r++) for (let i = 0; i < n - 1; i++) {
        const a = first + r * n + i;
        near.quad(a, a + 1, a + n, a + n + 1);
      }
      const z = START + (j + piece / 2) * step;
      near.cut([center(z) + side * 42, level(z) + 14, z], 52);
    }
  }

  const west = -1250, south = -560, cell = 13, nx = 194, nz = 214;
  const far = new Ground(nx * nz);
  const heights = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) heights[j * nx + i] = range(west + i * cell, south + j * cell);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = west + i * cell, z = south + j * cell;
    const at = (di: number, dj: number) => heights[clamp(j + dj, 0, nz - 1) * nx + clamp(i + di, 0, nx - 1)]!;
    const h = at(0, 0);
    const n = normalize([at(-1, 0) - at(1, 0), 2 * cell, at(0, -1) - at(0, 1)]);
    // Snow collects in the hollows and slides off the ribs.
    const hollow = (at(-2, 0) + at(2, 0) + at(0, -2) + at(0, 2)) / 4 - h;
    const hidden = Math.abs(x - center(clamp(z, START, END))) < 72 && z > START && z < END;
    const high = h + 42 * fbm2(x * 0.006, z * 0.006, 4);
    far.point([x, hidden ? level(clamp(z, START, END)) - 30 : h, z], n, [1 - smoothstep(95, 175, high), clamp(smoothstep(110, 260, high) * 0.85 + hollow * 0.02, 0, 1), 0, clamp(1 - hollow * 0.02, 0.5, 1)]);
  }
  const block = 20;
  for (let j = 0; j < nz - 1; j += block) for (let i = 0; i < nx - 1; i += block) {
    for (let r = j; r < Math.min(j + block, nz - 1); r++) for (let k = i; k < Math.min(i + block, nx - 1); k++) {
      const a = r * nx + k;
      far.quad(a, a + 1, a + nx, a + nx + 1);
    }
    far.cut([west + (i + block / 2) * cell, 120, south + (j + block / 2) * cell], block * cell * 0.72 + 190);
  }
  return [near, far];
}

const turned = (roll: () => number, tilt: number): Quat =>
  qMul(qAxis([roll() - 0.5, 0, roll() - 0.5], (roll() - 0.5) * 2 * tilt), qAxis([0, 1, 0], roll() * Math.PI * 2));
const pick = <T>(list: readonly T[], r: number) => list[Math.min(list.length - 1, Math.floor(r * list.length))]!;

/** Pieces of cliff from the kit: how far each reaches sideways and down from its middle, as a share of its size. */
const CRAGS = [{ model: "crag0", reach: 0.57, foot: 1 }, { model: "crag1", reach: 0.54, foot: 1 }, { model: "crag2", reach: 1.01, foot: 0.6 }] as const;

export function dressing(): Placement[] {
  const roll = random(117);
  const out: Placement[] = [];
  const boulders = ["boulder0", "boulder1", "boulder2", "boulder3"] as const;
  const grey = (): Vec3 => { const v = 0.78 + roll() * 0.44; return [v * (0.97 + roll() * 0.09), v, v * (0.95 + roll() * 0.08)]; };
  const green = (): Vec3 => { const v = 0.65 + roll() * 0.51; return [v * (0.7 + roll() * 0.55), v, v * (0.86 + roll() * 0.49)]; };
  // Bushes by the water run from olive to grey-green, duller than the conifers behind them.
  const willow = (): Vec3 => { const [r, v, b] = green(); return [r * 0.72, v * 0.57, b * 0.82]; };

  // The ones that count: each stands exactly where the hull will hit it.
  for (const r of rocks) {
    out.push({ model: pick(boulders, roll()), position: [r.x, bedHeight(r.x, r.z) - r.radius * 0.16, r.z], rotation: turned(roll, 0.25), scale: r.radius * 1.2, tint: grey() });
    for (let i = 0; i < 2; i++) {
      const a = roll() * 6.28, d = r.radius * (0.72 + 0.2 * roll());
      const x = r.x + Math.cos(a) * d, z = r.z + Math.sin(a) * d;
      out.push({ model: pick(boulders, roll()), position: [x, bedHeight(x, z) - 0.22, z], rotation: turned(roll, 0.6), scale: r.radius * (0.3 + 0.22 * roll()), tint: grey() });
    }
  }
  for (const side of sides) {
    for (let z = START + 4; z < END; z += 0.62) {
      const at = z + roll() * 0.6, c = sheer(at, side), size = 0.22 + roll() ** 3.2 * (1.5 + c);
      // Against a wall they lie at its foot. None cling to the face.
      const d = Math.min(size * 0.55 + roll() ** 1.6 * 3.2 - 0.1, lerp(9, Math.max(0.3, wall(at, side).foot + size * 0.2), smoothstep(0.1, 0.5, c)));
      const p = shore(at, side, d);
      p[1] -= size * (0.12 + 0.2 * roll());
      out.push({ model: pick(boulders, roll()), position: p, rotation: turned(roll, 0.7), scale: size, tint: grey() });
      for (let i = 0; i < 2; i++) {
        const q = shore(at + roll(), side, Math.min(0.1 + roll() * 2.6, Math.max(0.2, wall(at, side).foot))), s = 0.08 + roll() ** 2 * 0.2;
        out.push({ model: roll() < 0.5 ? "cobble0" : "cobble1", position: [q[0], q[1] + s * 0.1, q[2]], rotation: turned(roll, 1), scale: s, tint: grey() });
      }
    }
    // Crags break the outline that a height field alone would leave smooth.
    for (let z = START; z < END; z += 2.7) {
      const at = z + roll() * 2, { c, foot, run, top } = wall(at, side);
      if (c < 0.35 || cascades.some((f) => f.side === side && Math.abs(f.z - at) < 3.2)) continue;
      const level = roll(), size = (1.9 + roll() * 3.1) * (0.6 + 0.5 * c);
      const p = shore(at, side, foot + run * (0.15 + 0.85 * level) + size * 0.12);
      p[1] = Math.min(p[1], p[1] - size * 0.2 + top * 0.03);
      const crag = pick(CRAGS, roll());
      // One whose foot comes down to the water stands back, so that the hull never passes through it.
      if (p[1] - crag.foot * size < bedHeight(p[0], at) + 2.8) p[0] += side * Math.max(0, crag.reach * size - 0.4 - side * (p[0] - center(at)) + halfWidth(at));
      out.push({ model: crag.model, position: p, rotation: turned(roll, 0.16), scale: size, tint: grey() });
    }
    // Trees crowd the rims and thin out down the gentler banks.
    for (let z = START; z < END; z += 0.5) {
      const at = z + roll(), { c, foot, run } = wall(at, side);
      const edge = foot + run * lerp(0.35, 1.02, c);
      const d = edge + 0.5 + roll() ** 1.9 * (78 - edge);
      const p = shore(at, side, d), slope = (bank(at, side, d + 0.6) - bank(at, side, d - 0.6)) / 1.2;
      if (slope > 1.5) continue;
      const young = roll() ** 2, tall = lerp(13, 3.2, young) * (0.72 + 0.38 * Math.min(1, d / 22)) * (0.8 + 0.4 * roll());
      p[1] -= 0.25;
      out.push({ model: pick(["spruce", "fir", "spruce", "pine", "fir"] as const, roll()), position: p, rotation: turned(roll, 0.07), scale: tall, tint: green() });
    }
    for (let z = START; z < END; z += 0.3) {
      const at = z + roll() * 0.3, { c, foot } = wall(at, side);
      const d = 1 + roll() ** 1.5 * 12, slope = (bank(at, side, d + 0.4) - bank(at, side, d - 0.4)) / 0.8;
      if (slope > 1.7 || (c > 0.6 && d < foot)) continue;
      const fern = roll() < 0.62;
      out.push({ model: fern ? "fern" : "shrub", position: shore(at, side, d), rotation: turned(roll, 0.25), scale: fern ? 0.55 + roll() * 0.7 : 0.7 + roll() * 1.3, tint: willow() });
    }
    for (let z = START + 12; z < END; z += 23) {
      const at = z + roll() * 14;
      if (sheer(at, side) > 0.7) continue;
      const p = shore(at, side, 1 + roll() * 2);
      p[1] += 0.28;
      out.push({ model: "log", position: p, rotation: qMul(qAxis([0, 1, 0], roll() * 6.28), qAxis([0, 0, 1], (roll() - 0.5) * 0.3)), scale: 2.2 + roll() * 2.6 });
    }
  }
  // Forest on the valley sides, drawn as cards.
  for (let i = 0; i < 9000; i++) {
    const side = pick(sides, roll()), z = -260 + roll() * 1250, d = 84 + roll() ** 1.5 * 430;
    const x = center(clamp(z, START, END)) + side * d, y = range(x, z);
    if (y + 42 * fbm2(x * 0.006, z * 0.006, 4) > 130 + roll() * 40 || noise2(x * 0.016, z * 0.016) < -0.22) continue;
    out.push({ model: pick(["spruceCard", "firCard", "spruceCard"] as const, roll()), position: [x, y - 1.5, z], rotation: qAxis([0, 1, 0], roll() * 6.28), scale: 12 + roll() * 13, tint: green() });
  }
  return out;
}

/** Strokes of each numeral as points from -1 to 1, x to the right and y up. */
const NUMERALS: readonly (readonly (readonly number[])[])[] = [
  [[0, 1, -0.43, 0.9, -0.78, 0.62, -0.97, 0.22, -0.97, -0.22, -0.78, -0.62, -0.43, -0.9, -0, -1, 0.43, -0.9, 0.78, -0.62, 0.97, -0.22, 0.97, 0.22, 0.78, 0.62, 0.43, 0.9, 0, 1]],
  [[-0.6, 0.55, 0.1, 1, 0.1, -1]],
  [[-0.87, 0.59, -0.71, 0.79, -0.43, 0.93, -0.09, 1, 0.27, 0.97, 0.59, 0.87, 0.81, 0.69, 0.9, 0.48, 0.85, 0.26, -0.95, -1, 1, -1]],
  [[-0.79, 0.81, -0.43, 0.96, 0.02, 1, 0.43, 0.9, 0.72, 0.7, 0.8, 0.45, 0.66, 0.2, 0.33, 0.02, -0.1, -0.04, -0.1, 0, 0.42, -0.06, 0.8, -0.24, 0.95, -0.48, 0.83, -0.73, 0.47, -0.92, -0.03, -1, -0.55, -0.95, -0.96, -0.79]],
  [[0.5, -1, 0.5, 1, -1, -0.35, 1, -0.35]],
  [[0.85, 1, -0.7, 1, -0.85, 0.12, -0.7, 0.13, -0.25, 0.23, 0.24, 0.21, 0.66, 0.05, 0.9, -0.2, 0.93, -0.49, 0.74, -0.75, 0.36, -0.94, -0.12, -1, -0.59, -0.93, -0.96, -0.74]],
  [[0.6, 1, -0.55, 0.25, -0.82, -0.1, -0.54, 0.1, -0.14, 0.19, 0.28, 0.17, 0.65, 0.04, 0.88, -0.18, 0.95, -0.44, 0.82, -0.7, 0.54, -0.9, 0.14, -0.99, -0.28, -0.97, -0.65, -0.84, -0.88, -0.62, -0.95, -0.36, -0.82, -0.1]],
  [[-0.95, 1, 0.95, 1, -0.3, -1]],
  [[0, 0, 0.4, 0.07, 0.69, 0.25, 0.8, 0.5, 0.69, 0.75, 0.4, 0.93, 0, 1, -0.4, 0.93, -0.69, 0.75, -0.8, 0.5, -0.69, 0.25, -0.4, 0.07, -0, 0, 0, 0, 0.5, -0.07, 0.87, -0.25, 1, -0.5, 0.87, -0.75, 0.5, -0.93, 0, -1, -0.5, -0.93, -0.87, -0.75, -1, -0.5, -0.87, -0.25, -0.5, -0.07, -0, 0]],
  [[-0.6, -1, 0.55, -0.25, 0.82, 0.1, 0.95, 0.36, 0.88, 0.62, 0.65, 0.84, 0.28, 0.97, -0.14, 0.99, -0.54, 0.9, -0.82, 0.7, -0.95, 0.44, -0.88, 0.18, -0.65, -0.04, -0.28, -0.17, 0.14, -0.19, 0.54, -0.1, 0.82, 0.1]],
];

/** Slalom poles on wires strung bank to bank, as on a real course. Points carry position, kind, normal and colour.
 * Kind is the gate's number. Poles swing, so each point also knows how far it hangs below the wire. */
export function slalom() {
  const points: number[] = [], triangles: number[] = [];
  const point = (p: Vec3, n: Vec3, tint: Vec3, gate: number, hang: number) => points.push(...p, gate, ...n, hang, ...tint) / 11 - 1;
  const tube = (a: Vec3, b: Vec3, r: number, tint: Vec3, gate: number, top: number) => {
    const d = normalize(sub(b, a));
    const x = normalize(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), y = cross(d, x);
    const ids: number[] = [];
    for (let i = 0; i < 8; i++) {
      const t = i / 8 * Math.PI * 2, n: Vec3 = [0, 1, 2].map((k) => x[k]! * Math.cos(t) + y[k]! * Math.sin(t)) as Vec3;
      for (const p of [a, b]) ids.push(point(add(p, [n[0] * r, n[1] * r, n[2] * r]), n, tint, gate, Math.max(0, top - p[1])));
    }
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      triangles.push(ids[i * 2]!, ids[i * 2 + 1]!, ids[j * 2]!, ids[j * 2]!, ids[i * 2 + 1]!, ids[j * 2 + 1]!);
    }
  };
  const box = (c: Vec3, w: number, h: number, tint: Vec3, gate: number, top: number, z = 0.012) => {
    for (const s of sides) {
      const ids = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => point([c[0] + x! * w, c[1] + y! * h, c[2] + s * z], [0, 0, s], tint, gate, top - c[1] - y! * h));
      triangles.push(ids[0]!, ids[1]!, ids[2]!, ids[2]!, ids[1]!, ids[3]!);
    }
  };
  const white: Vec3 = [0.86, 0.84, 0.78], red: Vec3 = [0.86, 0.055, 0.02], dark: Vec3 = [0.025, 0.03, 0.035], green: Vec3 = [0.015, 0.34, 0.1];
  // Enamel number plates on the centre wire. Local +X reads left when looking downstream.
  const plate = (x: number, y: number, z: number, gate: number) => {
    const ink = gate % 2 ? green : red;
    const digits = String(gate + 1);
    const half = 0.17 + digits.length * 0.115;
    const mid = y - 0.32;
    box([x, mid, z], half, 0.26, white, gate, y);
    box([x, mid, z], half - 0.025, 0.235, ink, gate, y, 0.022);
    for (const side of sides) {
      const pin = x + side * (half - 0.07);
      tube([pin, y, z], [pin, mid + 0.22, z], 0.014, dark, gate, y);
    }
    // Painted numerals, turned to read from either side.
    for (const s of sides) for (let i = 0; i < digits.length; i++) for (const line of NUMERALS[Number(digits[i])]!) {
      const middle = (i - (digits.length - 1) / 2) * 0.215;
      const at = (k: number): [number, number] => [x + s * (middle + line[k * 2]! * 0.075), mid + line[k * 2 + 1]! * 0.145];
      for (let k = 1; k * 2 < line.length; k++) {
        const [ax, ay] = at(k - 1), [bx, by] = at(k), l = Math.hypot(bx - ax, by - ay) || 1;
        const ux = (bx - ax) / l * 0.021, uy = (by - ay) / l * 0.021;
        // Each stroke runs on a little, which closes the joints.
        const ex = ux * 0.35, ey = uy * 0.35;
        const ids = [[ax - ex - uy, ay - ey + ux], [ax - ex + uy, ay - ey - ux], [bx + ex - uy, by + ey + ux], [bx + ex + uy, by + ey - ux]]
          .map(([px, py]) => point([px!, py!, z + s * 0.03], [0, 0, s], white, gate, y - py!));
        triangles.push(ids[0]!, ids[1]!, ids[2]!, ids[2]!, ids[1]!, ids[3]!);
      }
    }
  };
  const string = (x: number, z: number, half: number, gate: number, finish = false) => {
    const water = bedHeight(x, z), y = water + 3.5, hang = finish ? 0.9 : 0.42;
    for (const side of sides) {
      const px = x + side * half, colour = finish ? dark : gate % 2 ? green : red;
      for (let i = 0; i < 6; i++) {
        const a = y - 0.45 - i * (3.05 - hang) / 6, b = y - 0.45 - (i + 1) * (3.05 - hang) / 6;
        tube([px, a, z], [px, b, z], 0.062, i % 2 ? white : colour, gate, y);
      }
      tube([px, y, z], [px, y - 0.47, z], 0.012, dark, gate, y);
      // The wire sags between its anchors on the banks.
      const anchor = center(z) + side * (halfWidth(z) + 2.2);
      let last: Vec3 = [px, y, z];
      for (let i = 1; i <= 6; i++) {
        const t = i / 6, next: Vec3 = [lerp(px, anchor, t), y + 1.5 * t * t, z];
        tube(last, next, 0.014, dark, gate, y + 9); last = next;
      }
      tube([anchor, last[1] + 0.3, z], [anchor + side * 0.1, last[1] - 4.5, z], 0.07, [0.2, 0.14, 0.09], gate, 0);
    }
    tube([x - half, y, z], [x + half, y, z], 0.014, dark, gate, y + 9);
    if (!finish) return plate(x, y, z, gate);
    for (let row = 0; row < 4; row++) for (let i = 0; i < 40; i++)
      box([x - half + (i + 0.5) * half / 20, y - 0.12 - row * 0.24, z], half / 40, 0.12, (row + i) % 2 ? white : dark, gate, y);
  };
  gates.forEach((g, i) => string(g.x, g.z, g.halfWidth, i));
  string(center(LENGTH), LENGTH, halfWidth(LENGTH) - 0.4, gates.length, true);
  return { points: new Float32Array(points), triangles: new Uint32Array(triangles) };
}

/** Everything the water shader needs to know about the river, sampled over the channel.
 * First map: height above `level`, depth, current. Second: slope, foam made here, roughness. */
export const MAP = { across: 64, along: 1900, margin: 2 };
export function survey() {
  const { across: nx, along: nz, margin } = MAP;
  const shape = new Float32Array(nx * nz * 4), state = new Float32Array(nx * nz * 4);
  for (let j = 0; j < nz; j++) {
    const z = START + (END - START) * j / (nz - 1), wide = halfWidth(z) + margin, flat = level(z);
    const near = rocks.filter((r) => Math.abs(z - r.z) < 11), energy = rapid(z);
    let lip = 0, plunge = 0;
    for (const drop of drops) {
      const d = (z - drop.z) / drop.length;
      // White from the brink, heaviest in the hole at the foot, then thinning downstream.
      plunge = Math.max(plunge, smoothstep(0, 0.28, d) * smoothstep(1.1, 0.72, d));
      lip = Math.max(lip, smoothstep(0.1, 0.6, d) * smoothstep(3.1, 1.1, d));
    }
    for (let i = 0; i < nx; i++) {
      const off = (2 * i / (nx - 1) - 1) * wide, x = center(z) + off, k = (j * nx + i) * 4;
      const flow = current(x, z), e = 0.12;
      const edge = halfWidth(z) - Math.abs(off);
      // A clear tongue runs down the steep part of the drop. Broken water closes over it in the hole.
      const tongue = smoothstep(2.7, 0.25, Math.abs(off - 1.3 * Math.sin(z * 0.38))) * plunge;
      let foam = Math.max(lip * (0.84 + 0.32 * noise2(x * 0.9, z * 0.3) - 0.48 * tongue), smoothstep(0.9, 0.1, edge) * 0.55 * (0.4 + energy));
      for (const r of near) {
        const along = z - r.z, side = Math.abs(x - r.x), d = Math.hypot(x - r.x, along) - r.radius;
        // A pillow upstream, then two seams that trail away from the shoulders.
        foam = Math.max(foam, smoothstep(0.75, 0, d) * (along < 0 ? 1 : 0.75),
          smoothstep(0.75, 0, Math.abs(side - r.radius * (0.95 - along * 0.05))) * smoothstep(9, 1, along) * smoothstep(-0.4, 0.8, along) * 0.8,
          smoothstep(r.radius, 0, side) * smoothstep(4.5, 1, along) * smoothstep(0, 1, along) * 0.62);
      }
      for (const f of cascades) if (Math.sign(off) === f.side) foam = Math.max(foam, smoothstep(3.6, 0.8, Math.hypot(edge - 0.6, z - f.z)));
      shape[k] = bedHeight(x, z) - flat; shape[k + 1] = depth(x, z); shape[k + 2] = flow[0]; shape[k + 3] = flow[2];
      state[k] = (bedHeight(x + e, z) - bedHeight(x - e, z)) / (2 * e); state[k + 1] = (bedHeight(x, z + e) - bedHeight(x, z - e)) / (2 * e);
      state[k + 2] = clamp(foam, 0, 1); state[k + 3] = energy;
    }
  }
  return { shape, state };
}
