/** Combs hair, brows and lashes strand by strand over a finished head. Runs at build time. */
import { add, clamp, cross, dot, length, lerp, mix3, normalize, random, scale, smoothstep, sub, type Vec3 } from "../math.ts";
import type { Character } from "./cast.ts";
import type { Solid } from "./sdf.ts";
import { BROW, EYE, EYE_RADIUS, HAIR, LID, lids } from "./landmarks.ts";
import { hairline } from "./sculpt.ts";

/** Points in every strand. */
export const POINTS = 8;
export const KIND = { hair: 0, brow: 1, lash: 2 } as const;
/** Places are stored in steps of 1/16000 m. */
export const PRECISION = 16000;

export type Strands = {
  /** x, y, z and links along the ponytail (-1 on the head) per point, in steps of 1/`PRECISION`. */
  points: Int16Array<ArrayBuffer>;
  /** Outward direction, and light reaching the point, per point. */
  normals: Int8Array<ArrayBuffer>;
  /** Kind, a random number, width in hundredths of a millimetre, and how curled away the tip is, per strand. */
  looks: Uint8Array<ArrayBuffer>;
};

type Strand = { points: Vec3[]; normals: Vec3[]; kind: number; width: number; along?: number[]; shade?: number };

export const comb = ({ hair, face, build }: Character, head: Solid, cap: Solid): Strands => {
  const next = random(hair === "ponytail" ? 11 : 23);
  const either = () => next() * 2 - 1;
  const C = HAIR.centre;
  const strands: Strand[] = [];
  const both = (x: number, y: number, z: number) => Math.min(head.distance(x, y, z), cap.distance(x, y, z));
  /** Distance from the middle of the head to the surface in a direction. */
  const reach = (d: Vec3, solid: (x: number, y: number, z: number) => number) => {
    let r = 0.15;
    for (let i = 0; i < 24; i++) {
      const gap = solid(C[0] + d[0] * r, C[1] + d[1] * r, C[2] + d[2] * r);
      if (gap < 0.0002) break;
      r -= gap * 0.85;
    }
    return r;
  };
  const slope = (p: Vec3, solid: (x: number, y: number, z: number) => number): Vec3 => {
    const e = 0.003;
    return normalize([solid(p[0] + e, p[1], p[2]) - solid(p[0] - e, p[1], p[2]), solid(p[0], p[1] + e, p[2]) - solid(p[0], p[1] - e, p[2]), solid(p[0], p[1], p[2] + e) - solid(p[0], p[1], p[2] - e)]);
  };
  const anyway = (): Vec3 => {
    const y = either();
    const a = next() * Math.PI * 2;
    const q = Math.sqrt(1 - y * y);
    return [q * Math.cos(a), y, q * Math.sin(a)];
  };
  const onHead = (d: Vec3) => add(C, scale(d, reach(d, head.distance)));
  const line = (p: Vec3) => hairline(p[0], p[1], p[2], hair);
  const steps = Array.from({ length: POINTS }, (_, i) => i / (POINTS - 1));

  if (hair === "curls") {
    // Short wet curls spring out of the cap then turn back into it.
    for (let i = 0; i < 3400;) {
      const d = anyway();
      const root = add(C, scale(d, reach(d, cap.distance)));
      if (root[1] < 1.603 || line(root) < -0.005 || head.distance(...root) < 0) continue;
      const normal = slope(root, cap.distance);
      const x = normalize(cross(normal, anyway()));
      const y = cross(normal, x);
      const size = 0.003 + next() * 0.006;
      const points = steps.map(t => {
        const a = t * Math.PI * 2.5;
        const p = add(scale(x, Math.cos(a)), scale(y, Math.sin(a)));
        return add(root, scale(add(p, scale(normal, 1.4 * Math.sin(t * Math.PI) - 0.32)), size));
      });
      strands.push({ points, normals: points.map(() => normal), kind: KIND.hair, width: 0.55 + 0.4 * next(), shade: 0.78 });
      i++;
    }
  } else if (hair === "ponytail" || hair === "knot") {
    const T = HAIR.tail;
    const knot = sub(T[0]!, C);
    const pole = normalize(knot);
    /** Pulled back over the head from `d` to the tie, as far as `end`. */
    const back = (d: Vec3, end: number, layer: number, wave: number, width: number, bump = 0) => {
      const angle = Math.acos(clamp(dot(d, pole), -1, 1));
      const flat = normalize(sub(d, scale(pole, dot(d, pole))));
      const side = cross(pole, flat);
      const stop = Math.min(0.1, angle * 0.5);
      const phase = next() * 6;
      const points: Vec3[] = [];
      const normals: Vec3[] = [];
      for (const t of steps) {
        const q = t * end;
        const a = lerp(angle, stop, q);
        const w = wave * Math.sin(q * 7 + phase) * q * (1 - q) * 4;
        const dir = normalize(add(add(scale(pole, Math.cos(a)), scale(flat, Math.sin(a))), scale(side, w * Math.sin(a))));
        const r = Math.min(lerp(reach(dir, head.distance), reach(dir, both), smoothstep(0, 0.05, q)), length(knot) + 0.024 * smoothstep(0.1, 0.35, a))
          + (0.0014 * smoothstep(0, 0.05, q) + layer * smoothstep(0, 0.12, q)) * smoothstep(1.12, 0.85, q) + bump * Math.sin(Math.min(1, t * 1.05) * Math.PI) + 0.0016;
        const p = add(C, scale(dir, r));
        points.push(p);
        normals.push(normalize(mix3(slope(p, both), dir, 0.45)));
      }
      strands.push({ points, normals, kind: KIND.hair, width, shade: lerp(0.5, 1, clamp(layer / 0.003, 0, 1)) });
    };
    let left = 1500;
    while (left > 0) {
      const d = anyway();
      if (line(onHead(d)) < 0.0005 || dot(d, pole) > 0.985) continue;
      const layer = next() ** 1.3 * 0.0034;
      back(d, 1, layer, 0.05, 0.85 + 0.4 * next());
      left--;
    }
    // Along the hairline: dense roots, then short new growth that never reached the tie.
    for (let edge = 0; edge < 1800;) {
      const d = anyway();
      const l = line(onHead(d));
      if (l < -0.006 * next() ** 2 || l > 0.004) continue;
      if (edge < 1300) back(d, 1, 0.0005 + next() * 0.0022, 0.04, l < -0.0004 ? 0.46 : 0.62 + 0.35 * next());
      else back(normalize(add(d, scale(anyway(), 0.02))), 0.1 + 0.22 * next(), 0.0006 + next() * 0.001, 0.12, 0.2, 0.001 + next() * 0.004);
      edge++;
    }
    // Flyaways.
    for (let i = 0; i < 90;) {
      const d = anyway();
      if (line(onHead(d)) < 0.004) continue;
      back(d, 0.35 + 0.65 * next(), 0.002, 0.16, 0.16, 0.003 + next() ** 2 * 0.011);
      i++;
    }
    if (hair === "knot") {
      // Spiralling locks pinned to the head, so they don't swing with the ponytail joints.
      for (let i = 0; i < 520; i++) {
        const start = next() * 2 * Math.PI;
        const pitch = either();
        const normals: Vec3[] = steps.map(t => {
          const a = start + t * 2.5;
          const b = pitch + (t - 0.5) * 0.72;
          return [Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)];
        });
        const points = normals.map((n, j) => add(HAIR.knot, scale(n, 0.042 + 0.004 * Math.sin(steps[j]! * Math.PI))));
        strands.push({ points, normals, kind: KIND.hair, width: 0.73, shade: 0.84 });
      }
    } else {
      const curve = (points: Vec3[], t: number): Vec3 => {
        const at = (i: number) => points[clamp(i, 0, points.length - 1)]!;
        const q = clamp(t, 0, 1) * (points.length - 1);
        const i = Math.min(points.length - 2, Math.floor(q));
        const u = q - i;
        const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
        return [0, 1, 2].map((k) => 0.5 * (2 * b[k]! + (c[k]! - a[k]!) * u + (2 * a[k]! - 5 * b[k]! + 4 * c[k]! - d[k]!) * u * u + (3 * b[k]! - a[k]! - 3 * c[k]! + d[k]!) * u ** 3)) as Vec3;
      };
      // The tail: locks that wander, part, and end at different lengths.
      const wide = [0.0135, 0.0215, 0.0255, 0.0265, 0.0245, 0.0195, 0.013];
      const locks = Array.from({ length: 15 }, () => ({ a: next() * Math.PI * 2, r: 0.35 + 0.65 * next(), reach: 0.88 + 0.16 * next() }));
      for (let i = 0; i < 560; i++) {
        const lock = locks[i % locks.length]!;
        const a0 = next() * Math.PI * 2;
        const rim = i % 5 ? 1 - 0.32 * next() ** 1.6 : next();
        const loose = i > 510;
        const end = 3 * (loose ? 0.6 + 0.5 * next() : lock.reach * (0.8 + 0.22 * next() ** 0.5));
        const phase = next() * 6;
        const points: Vec3[] = [];
        const normals: Vec3[] = [];
        const along: number[] = [];
        for (const t of steps) {
          const q = t * end;
          const middle = q > 3 ? add(T[3]!, scale(sub(T[3]!, T[2]!), q - 3)) : curve(T, q / 3);
          const ahead = curve(T, Math.min(1, q / 3 + 0.02));
          const behind = curve(T, Math.min(0.98, q / 3));
          const d = normalize(sub(ahead, behind));
          const N = normalize(cross([1, 0, 0], d));
          const pull = smoothstep(0.6, 3, q) * (loose ? 0.2 : 0.72);
          const own: Vec3 = [Math.cos(a0) * rim, Math.sin(a0) * rim, 0];
          const [lx, ly] = [lerp(own[0], Math.cos(lock.a) * lock.r, pull), lerp(own[1], Math.sin(lock.a) * lock.r, pull)];
          const k = Math.min(q * 2, wide.length - 1.001);
          const w = lerp(wide[Math.floor(k)]!, wide[Math.floor(k) + 1]!, k % 1) * (loose ? 1.12 : 1);
          const swing = 0.0022 * t * (loose ? 2.6 : 1);
          const [ox, oy] = [lx * w + Math.sin(q * 2.6 + phase) * swing, ly * w + Math.cos(q * 2.1 + phase) * swing];
          points.push(add(add(middle, [ox, 0, 0]), scale(N, oy)));
          normals.push(normalize(add(add([ox, 0, 0], scale(N, oy)), scale(N, 0.002))));
          along.push(Math.min(3, q));
        }
        strands.push({ points, normals, kind: KIND.hair, width: loose ? 0.2 : 0.75 + 0.4 * next(), along, shade: 0.35 + 0.65 * rim });
      }
    }
  } else {
    // Full on top, pushed forwards and up in clumps, clipped short at the sides.
    const brink = (p: Vec3) => p[1] - (1.677 + 0.013 * smoothstep(0.02, 0.07, p[2]) - 0.022 * smoothstep(-0.05, -0.09, p[2]));
    const grow = (root: Vec3) => {
      const n = slope(root, head.distance);
      const top = smoothstep(0, 0.035, brink(root));
      const front = smoothstep(0.005, 0.06, root[2]);
      const long = lerp(0.01, 0.031, top) * (0.82 + 0.36 * next()) * (1 + 0.1 * front);
      let d = normalize(add(add(scale(n, 0.85), [root[0] * 2.5, 0.2 + 0.25 * front, 0.55 * top - 0.25 * (1 - top)]), scale(anyway(), 0.24)));
      const points: Vec3[] = [add(root, scale(n, -0.001))];
      for (let i = 1; i < POINTS; i++) {
        const t = i / (POINTS - 1);
        d = normalize(add(d, [0.05 * Math.sin(root[0] * 90 + root[2] * 60), (top > 0.4 ? -0.1 - 0.14 * t + 0.1 * front : -0.34), top > 0.4 ? 0.2 : -0.05]));
        let p = add(points[i - 1]!, scale(d, long / (POINTS - 1)));
        const gap = both(...p) - 0.0008;
        if (gap < 0) p = add(p, scale(slope(p, both), -gap));
        points.push(p);
      }
      return points;
    };
    const root = () => {
      for (;;) {
        const d = anyway();
        if (d[1] < 0.1) continue;
        const p = onHead(d);
        if (brink(p) > 0 && line(p) > 0) return p;
      }
    };
    const guides = Array.from({ length: 74 }, () => grow(root()));
    for (let i = 0; i < 2300; i++) {
      let start = root();
      // A third of them along the front edge, where the parting would otherwise show.
      if (i % 3 === 0) while (start[2] < 0.035 || brink(start) > 0.02) start = root();
      const own = grow(start);
      let guide = guides[0]!;
      for (const g of guides) if (length(sub(g[0]!, start)) < length(sub(guide[0]!, start))) guide = g;
      const loose = i % 13 === 0;
      const points = own.map((p, k) => {
        const t = steps[k]!;
        const pull = loose ? 0.1 * t : 0.82 * t ** 0.9;
        return mix3(p, add(guide[k]!, scale(sub(own[0]!, guide[0]!), 1 - 0.8 * t)), pull);
      });
      strands.push({ points, normals: points.map((p, k) => normalize(mix3(normalize(sub(p, C)), slope(own[0]!, head.distance), 0.5 - 0.3 * steps[k]!))), kind: KIND.hair, width: loose ? 0.3 : 0.62 + 0.4 * next(), shade: 0.8 });
    }
    // The clipped sides, just long enough to break the outline.
    for (let i = 0; i < 1500;) {
      const p = onHead(anyway());
      const l = line(p);
      if (l < 0.001 || brink(p) > 0.004 || (Math.abs(p[0]) > 0.068 && p[1] < 1.637 && p[2] > -0.045)) continue;
      const n = slope(p, head.distance);
      const long = lerp(0.0022, 0.0075, smoothstep(1.59, 1.68, p[1])) * (0.7 + 0.5 * next());
      const lay = normalize(add(add([0, -0.75, -0.45], scale(n, 0.55)), scale(anyway(), 0.3)));
      const points = steps.map((t) => add(p, scale(normalize(mix3(n, lay, 0.35 + 0.5 * t)), long * t)));
      strands.push({ points, normals: points.map(() => n), kind: KIND.brow, width: 0.2, shade: 0.75 });
      i++;
    }
  }

  for (const m of [1, -1]) {
    // Brows: upright by the nose, then sweeping out and down.
    const count = Math.round(105 * Math.sqrt(face.browHair));
    for (let i = 0; i < count; i++) {
      const t = next() ** 0.9;
      const thick = lerp(BROW.inner, BROW.outer, t * t) * face.browHair;
      const v = either();
      const x = (BROW.start + BROW.length * t) * m;
      const y = BROW.height + 0.0085 * Math.sin(t * 2.3) - 0.004 * t - (face.browHair - 1) * 0.008 + v * thick * 0.95 - 0.0008;
      let z = 0.115;
      for (let k = 0; k < 16; k++) z -= Math.max(0, head.distance(x, y, z)) * 0.8;
      const p: Vec3 = [x, y, z];
      const n = slope(p, head.distance);
      const rise = lerp(1.25, -0.25, smoothstep(0, 0.55, t)) - v * 0.35;
      let d: Vec3 = [Math.cos(rise) * m, Math.sin(rise), 0];
      d = normalize(add(sub(d, scale(n, dot(d, n))), scale(n, 0.16)));
      const long = lerp(0.0062, 0.0048, t) * (0.75 + 0.5 * next());
      const points = steps.map((s) => add(add(p, scale(d, long * s)), scale(n, -0.0012 * s * s + 0.0001)));
      strands.push({ points, normals: points.map(() => n), kind: KIND.brow, width: 0.15 + 0.06 * next() });
    }
    // Lashes: two rows above, a sparse one below.
    for (const [up, count, long] of [[1, 84, 0.0034 + 0.0052 * face.lashes], [-1, 26, 0.0016 + 0.0018 * face.lashes]] as const)
      for (let i = 0; i < count; i++) {
        const u = lerp(-0.86, 0.97, (i + next()) / count);
        const x = u * LID.half;
        const q = lids(x);
        const y = up > 0 ? q.top + 0.0002 : q.low - 0.0003;
        const r = EYE_RADIUS + 0.0016;
        const z = Math.sqrt(Math.max(0, r * r - x * x - y * y));
        const p: Vec3 = [(EYE[0] + x) * m, EYE[1] + y, EYE[2] + z];
        const n = normalize([x * m, y, z]);
        const out: Vec3 = normalize([(u * 0.55 + 0.1) * m + either() * 0.08, up > 0 ? -0.12 : -0.5, 0.9]);
        const size = long * (0.62 + 0.42 * smoothstep(-0.9, 0.7, u)) * (0.8 + 0.3 * next());
        const points = steps.map((s) => add(add(p, scale(out, size * s * (1 - 0.22 * s))), [0, up * size * (up > 0 ? 0.62 : 0.2) * s * s, 0]));
        strands.push({ points, normals: points.map(() => n), kind: KIND.lash, width: (up > 0 ? 0.19 : 0.09) * (0.7 + 0.5 * face.lashes) });
      }
  }

  const total = strands.length * POINTS;
  const out: Strands = { points: new Int16Array(total * 4), normals: new Int8Array(total * 4), looks: new Uint8Array(strands.length * 4) };
  strands.forEach((s, i) => {
    out.looks.set([s.kind, Math.floor(next() * 256), Math.round(s.width * 100), 0], i * 4);
    for (let k = 0; k < POINTS; k++) {
      const o = (i * POINTS + k) * 4;
      const p = s.points[k]!;
      const n = s.normals[k]!;
      let shade = 0;
      for (const r of [0.004, 0.012, 0.03]) shade += clamp(1 - both(p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r) / r, 0, 1) / 3;
      const open = clamp(1 - shade * 0.7, 0.15, 1) * lerp((s.shade ?? 1), 1, 0.35);
      out.points.set([...scale(p, build.height * PRECISION), s.along ? s.along[k]! * 4000 : -4000].map(Math.round), o);
      out.normals.set([n[0] * 127, n[1] * 127, n[2] * 127, open * 127].map(Math.round), o);
    }
  });
  return out;
};
