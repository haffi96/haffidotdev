/** Ravenhorn itself: the run as snow to ride on, the peaks round it, the forest, and the flags. All of it is built from
 * the functions in piste.ts, so what is drawn is what the board meets. */
import { clamp, cross, lerp, normalize, qAxis, qMul, random, smoothstep, sub, type Quat, type Vec3 } from "@haffi/engine/math";
import { fbm2, noise2, ridges2 } from "@haffi/engine/noise";
import { Snowdrift } from "@haffi/engine/snow/snowfield";
import { Equipment } from "@haffi/engine/world/equipment";
import { Ground, type Placement } from "@haffi/engine/world/landscape";
import { center, END, gates, halfWidth, height, kickers, LENGTH, level, powder, sides, START, trunks } from "./piste.ts";

/** Metres beyond the edge of the run that its own snow reaches. */
const REACH = 62;
const BESIDE = [0.7, 1.5, 2.4, 3.4, 4.5, 5.7, 7, 8.6, 10.5, 13, 16, 20, 25, 31, 39, 49, REACH];

/** Rows lie closer together over the jumps, and one lies exactly along each lip. */
const rows = (() => {
  const out: number[] = [];
  for (let z = START; z < END;) {
    out.push(z);
    const k = kickers.find((j) => z > j.z - j.run - 1 && z < j.z + 1.4);
    let next = z + (k ? 0.3 : 0.6);
    if (k) for (const at of [k.z, k.z + 0.3, k.z + 0.9]) if (z < at - 0.02 && next > at - 0.1) { next = at; break; }
    z = next;
  }
  return [...out, END];
})();

export function snow() {
  const inner = 34, n = inner + 1 + 2 * BESIDE.length, drift = new Snowdrift(rows.length * n);
  const offset = (z: number, i: number) => {
    const wide = halfWidth(z), k = i - BESIDE.length;
    return k < 0 ? -wide - BESIDE[-k - 1]! : k > inner ? wide + BESIDE[k - inner - 1]! : wide * (2 * k / inner - 1);
  };
  const spots = rows.map((z) => Array.from({ length: n }, (_, i): Vec3 => { const x = center(z) + offset(z, i); return [x, height(x, z), z]; }));
  rows.forEach((z, j) => {
    for (let i = 0; i < n; i++) {
      const at = (r: number, c: number) => spots[clamp(r, 0, rows.length - 1)]![clamp(c, 0, n - 1)]!;
      const p = at(j, i), up = normalize(cross(sub(at(j + 1, i), at(j - 1, i)), sub(at(j, i + 1), at(j, i - 1))));
      const off = offset(z, i), k = kickers.find((q) => Math.abs(q.z - z) < q.run + 1);
      const on = k ? smoothstep(k.wide + 0.4, k.wide, Math.abs(p[0] - k.x)) : 0;
      // Dye marks the lip, and both sides of the way up to it.
      const s = k ? z - k.z : 0, dye = k ? on * Math.max(smoothstep(-0.75, -0.55, s) * smoothstep(0.35, 0.1, s), smoothstep(k.wide - 0.9, k.wide - 0.6, Math.abs(p[0] - k.x)) * smoothstep(-k.run, -k.run + 0.5, s) * smoothstep(0.2, 0, s) * (Math.floor(s / 1.2 + 90) % 2)) : 0;
      // The middle of a hollow sees less of the sky than its rim.
      const hollow = (at(j - 3, i)[1] + at(j + 3, i)[1] + at(j, i - 2)[1] + at(j, i + 2)[1]) / 4 - p[1];
      drift.point(p, up[1] < 0 ? [-up[0], -up[1], -up[2]] : up, off, { deep: Math.max(powder(p[0], z), 0), dye, open: clamp(1 - Math.max(0, hollow) * 0.45, 0.6, 1) });
    }
  });
  const piece = 48;
  for (let j = 0; j < rows.length - 1; j += piece) {
    const end = Math.min(j + piece, rows.length - 1);
    for (let r = j; r < end; r++) for (let i = 0; i < n - 1; i++) { const a = r * n + i; drift.quad(a, a + 1, a + n, a + n + 1); }
    const z = (rows[j]! + rows[end]!) / 2;
    drift.cut([center(z), level(z) + 8, z], 90 + (rows[end]! - rows[j]!) / 2);
  }
  return drift;
}

/** The country beyond. The run comes down a spur, with a deep valley in front of it and a wall of peaks behind that. */
function country(x: number, z: number) {
  const along = clamp(z, START, END), off = Math.abs(x - center(along)), past = Math.max(0, z - END), before = Math.max(0, START - z);
  const rim = height(center(along) + Math.sign(x - center(along) || 1) * (halfWidth(along) + Math.min(off, REACH)), along);
  const crest = ridges2(x * 0.00125 + 7.3, z * 0.00125 + 2.6, 7), low = fbm2(x * 0.004, z * 0.004, 4);
  // Shoulders rise beside the run, the valley floor drops away below it, and everything climbs again further out.
  const shoulder = smoothstep(60, 620, off) * (90 + crest * 470) * (1 - 0.72 * smoothstep(0, 700, past));
  const valley = level(along) - past * 0.34 * smoothstep(900, 0, past) - smoothstep(0, 420, past) * 60;
  const wall = smoothstep(620, 1700, past) * (210 + crest * 820) + smoothstep(700, 1300, off) * crest * 300;
  const back = smoothstep(0, 420, before) * (60 + crest * 420) + before * 0.3;
  const wide = valley + shoulder + wall + back + low * 46 * smoothstep(70, 240, off + past + before);
  return lerp(rim - 0.35, wide, smoothstep(REACH - 6, 190, off + past * 0.8 + before * 0.8));
}

export function peaks(): Ground {
  const west = -1560, north = -900, cell = 19.5, nx = 161, nz = 190, ground = new Ground(nx * nz);
  const heights = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) heights[j * nx + i] = country(west + i * cell, north + j * cell);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = west + i * cell, z = north + j * cell, along = clamp(z, START, END);
    const at = (di: number, dj: number) => heights[clamp(j + dj, 0, nz - 1) * nx + clamp(i + di, 0, nx - 1)]!;
    const n = normalize([at(-1, 0) - at(1, 0), 2 * cell, at(0, -1) - at(0, 1)]), h = at(0, 0);
    const hollow = (at(-2, 0) + at(2, 0) + at(0, -2) + at(0, 2)) / 4 - h;
    const hidden = Math.abs(x - center(along)) < halfWidth(along) + REACH - 22 && z > START + 12 && z < END - 12;
    // Snow slides off whatever is steep and fills whatever is hollow.
    const held = clamp(smoothstep(0.52, 0.82, n[1]) * 0.75 + 0.42 + hollow * 0.03, 0.15, 1);
    ground.point([x, hidden ? h - 30 : h, z], n, [0, held, 0, clamp(1 - hollow * 0.012, 0.6, 1)]);
  }
  const block = 20;
  for (let j = 0; j < nz - 1; j += block) for (let i = 0; i < nx - 1; i += block) {
    for (let r = j; r < Math.min(j + block, nz - 1); r++) for (let k = i; k < Math.min(i + block, nx - 1); k++) { const a = r * nx + k; ground.quad(a, a + 1, a + nx, a + nx + 1); }
    ground.cut([west + (i + block / 2) * cell, -60, north + (j + block / 2) * cell], block * cell * 0.72 + 420);
  }
  return ground;
}

const pick = <T>(list: readonly T[], r: number) => list[Math.min(list.length - 1, Math.floor(r * list.length))]!;
export function forest(): Placement[] {
  const roll = random(311), out: Placement[] = [];
  const turned = (tilt: number): Quat => qMul(qAxis([roll() - 0.5, 0, roll() - 0.5], (roll() - 0.5) * 2 * tilt), qAxis([0, 1, 0], roll() * 6.28));
  const green = (): Vec3 => { const v = 0.5 + roll() * 0.34; return [v * (0.74 + roll() * 0.3), v, v * (0.95 + roll() * 0.35)]; };
  const conifer = () => pick(["spruce", "fir", "spruce", "fir", "pine"] as const, roll());
  for (const t of trunks) out.push({ model: conifer(), position: [t.x, height(t.x, t.z) - 0.35, t.z], rotation: turned(0.05), scale: t.tall, tint: green() });
  for (const side of sides) {
    for (let z = START - 8; z < END + 20; z += 0.42) {
      const at = z + roll(), d = 17 + roll() ** 1.5 * (REACH - 20), x = center(at) + side * (halfWidth(at) + d);
      if (noise2(x * 0.03, at * 0.03) < -0.3) continue;
      out.push({ model: conifer(), position: [x, height(x, at) - 0.4, at], rotation: turned(0.05), scale: 6 + 10 * roll() ** 1.3, tint: green() });
    }
    // Rock breaks through the banks where they are steepest.
    for (let z = START; z < END; z += 11) {
      const at = z + roll() * 9, d = 13 + roll() * 14, x = center(at) + side * (halfWidth(at) + d), size = 1.2 + roll() ** 2 * 3.4;
      if (roll() < 0.42) continue;
      const model = pick(["crag0", "crag1", "boulder0", "boulder1", "boulder2"] as const, roll()), v = 0.75 + roll() * 0.4;
      out.push({ model, position: [x, height(x, at) + size * 0.1, at], rotation: turned(0.3), scale: size, tint: [v, v, v * 1.03] });
    }
  }
  for (let i = 0; i < 11000; i++) {
    const z = -420 + roll() * 2300, along = clamp(z, START, END), d = halfWidth(along) + REACH - 8 + roll() ** 1.6 * 640, x = center(along) + pick(sides, roll()) * d * (z > END ? 1.5 * roll() : 1);
    if (z > START - 20 && z < END + 20 && Math.abs(x - center(along)) < halfWidth(along) + REACH - 10) continue;
    const y = country(x, z);
    if (y > level(along) + 150 + 60 * noise2(x * 0.01, z * 0.01) || noise2(x * 0.009, z * 0.009) < -0.12 || Math.abs(country(x + 4, z) - y) > 5) continue;
    out.push({ model: pick(["spruceCard", "firCard"] as const, roll()), position: [x, y - 1.2, z], rotation: qAxis([0, 1, 0], roll() * 6.28), scale: 9 + roll() * 11, tint: green() });
  }
  return out;
}

const red: Vec3 = [0.74, 0.03, 0.02], blue: Vec3 = [0.02, 0.1, 0.62], white: Vec3 = [0.9, 0.9, 0.88], dark: Vec3 = [0.03, 0.035, 0.045], gold: Vec3 = [0.92, 0.5, 0.03];
/** Flags beside each gate and each lip, and the arch over the line. One part, since none of it moves. */
export function flags() {
  const m = new Equipment();
  const cloth = (x: number, y: number, z: number, wide: number, tall: number, paint: (u: number, v: number) => Vec3, sway: number) =>
    m.loft(0, 10, 20, (u, a) => {
      // A flattened tube stands for cloth with two sides.
      const v = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.25, t = v * 0.5 + 0.5;
      return [x + (t - 0.5) * wide, y + (u - 0.5) * tall, z + 0.012 * Math.sin(a) + sway * Math.sin(t * 5 + u * 2 + x) * t];
    }, (u, a) => paint(u, Math.cos(a) * 0.5 + 0.5), 0.05);
  const pole = (x: number, z: number, tall: number, colour: Vec3, r = 0.016) => { const y = height(x, z); m.tube(0, [x, y - 0.3, z], [x, y + tall, z], r, colour, 0.4); return y; };
  gates.forEach((g, i) => {
    const colour = i % 2 ? blue : red;
    for (const side of sides) {
      const inside = g.x + side * g.half, outside = inside + side * 0.72;
      const a = pole(inside, g.z, 1.9, colour), b = pole(outside, g.z, 1.9, colour);
      cloth((inside + outside) / 2, (a + b) / 2 + 1.42, g.z, 0.72, 0.78, (u) => (Math.abs(u - 0.5) < 0.12 ? white : colour), 0.03);
    }
  });
  for (const k of kickers) for (const side of sides) {
    const x = k.x + side * (k.wide + 0.5), y = pole(x, k.z - 0.4, 2.3, dark);
    cloth(x + side * 0.24, y + 1.72, k.z - 0.4, 0.44, 1.05, (u) => (u > 0.82 || u < 0.12 ? dark : gold), 0.05);
  }
  const x = center(LENGTH), half = halfWidth(LENGTH) - 1.5, y = level(LENGTH);
  for (const side of sides) { const at = x + side * half; m.tube(0, [at, height(at, LENGTH) - 0.4, LENGTH], [at, y + 5.6, LENGTH], 0.14, dark, 0.3); }
  m.loft(0, 1, 4, (u, a) => [x + (u * 2 - 1) * half, y + 4.9 + 0.99 * Math.sin(a + Math.PI / 4), LENGTH + 0.14 * Math.cos(a + Math.PI / 4)], dark, 0.1);
  const cells = 36;
  for (const face of [-1, 1]) for (let row = 0; row < 3; row++) for (let i = row % 2; i < cells; i += 2) {
    const w = (half * 2) / cells, cx = x - half + (i + 0.5) * w, cy = y + 4.5 + row * 0.4;
    m.loft(0, 1, 4, (u, a) => [cx + Math.SQRT1_2 * w * Math.cos(a + Math.PI / 4) * (1 - u * 0.999), cy + Math.SQRT1_2 * 0.4 * Math.sin(a + Math.PI / 4) * (1 - u * 0.999), LENGTH + face * (0.11 + 0.002 * u)], white, 0.1);
  }
  return m;
}
