/** Solids made from blended shapes, and a mesher that turns them into triangles. Negative is inside. */
import { type Quat, type Vec3 } from "../math.ts";

export type Shape = {
  distance: (x: number, y: number, z: number) => number;
  /** How softly it blends into what came before, metres. */
  blend: number;
  /** Joint that moves it, for skinning. Shapes that only carve have none. */
  joint: string | undefined;
  carve: boolean;
  /** A sphere that holds the whole shape: x, y, z, radius. Lets far shapes be skipped. */
  bound?: readonly [number, number, number, number] | undefined;
};
type Distance = Shape["distance"] & { bound?: Shape["bound"] };

const bounded = (bound: NonNullable<Shape["bound"]>, distance: Shape["distance"]): Distance => Object.assign(distance, { bound });

/** A capsule whose ends differ in radius. */
export const cone = (a: Vec3, b: Vec3, ra: number, rb: number): Distance => {
  const bx = b[0] - a[0];
  const by = b[1] - a[1];
  const bz = b[2] - a[2];
  const l2 = bx * bx + by * by + bz * bz;
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  return bounded([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, Math.sqrt(l2) / 2 + Math.max(ra, rb)], (px, py, pz) => {
    const x = px - a[0];
    const y = py - a[1];
    const z = pz - a[2];
    const h = x * bx + y * by + z * bz;
    const k = h - l2;
    const cx = x * l2 - bx * h;
    const cy = y * l2 - by * h;
    const cz = z * l2 - bz * h;
    const x2 = cx * cx + cy * cy + cz * cz;
    const y2 = h * h * l2;
    const z2 = k * k * l2;
    const s = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(k) * a2 * z2 > s) return Math.sqrt(x2 + z2) * il2 - rb;
    if (Math.sign(h) * a2 * y2 < s) return Math.sqrt(x2 + y2) * il2 - ra;
    return (Math.sqrt(x2 * a2 * il2) + h * rr) * il2 - ra;
  });
};

/** An ellipsoid, optionally turned by a quaternion. */
export const ellipsoid = (c: Vec3, r: Vec3, q?: Quat): Distance => {
  // Rows of the inverse rotation.
  const m = q
    ? [
        1 - 2 * (q[1] ** 2 + q[2] ** 2), 2 * (q[0] * q[1] + q[2] * q[3]), 2 * (q[0] * q[2] - q[1] * q[3]),
        2 * (q[0] * q[1] - q[2] * q[3]), 1 - 2 * (q[0] ** 2 + q[2] ** 2), 2 * (q[1] * q[2] + q[0] * q[3]),
        2 * (q[0] * q[2] + q[1] * q[3]), 2 * (q[1] * q[2] - q[0] * q[3]), 1 - 2 * (q[0] ** 2 + q[1] ** 2),
      ]
    : undefined;
  return bounded([...c, Math.max(...r)], (px, py, pz) => {
    let x = px - c[0];
    let y = py - c[1];
    let z = pz - c[2];
    if (m) {
      const tx = m[0]! * x + m[1]! * y + m[2]! * z;
      const ty = m[3]! * x + m[4]! * y + m[5]! * z;
      z = m[6]! * x + m[7]! * y + m[8]! * z;
      x = tx;
      y = ty;
    }
    x /= r[0];
    y /= r[1];
    z /= r[2];
    const k0 = Math.sqrt(x * x + y * y + z * z);
    const k1 = Math.sqrt((x / r[0]) ** 2 + (y / r[1]) ** 2 + (z / r[2]) ** 2);
    return k1 < 1e-6 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
  });
};

const smin = (a: number, b: number, k: number) => {
  const h = k - Math.abs(a - b);
  return h <= 0 ? Math.min(a, b) : Math.min(a, b) - (h * h) / (4 * k);
};

export class Solid {
  readonly shapes: Shape[] = [];
  /** Added at the end, for thickness and surface detail. */
  offset: (x: number, y: number, z: number) => number = () => 0;

  add(joint: string, blend: number, ...distances: Distance[]) {
    for (const distance of distances) this.shapes.push({ distance, blend, joint, carve: false, bound: distance.bound });
    return this;
  }
  carve(blend: number, ...distances: Distance[]) {
    for (const distance of distances) this.shapes.push({ distance, blend, joint: undefined, carve: true, bound: distance.bound });
    return this;
  }
  distance = (x: number, y: number, z: number) => {
    let d = 1;
    for (const s of this.shapes) {
      if (s.bound) {
        const gap = (s.carve ? -d : d) + s.blend + 0.015 + s.bound[3];
        if (gap <= 0) continue;
        const bx = x - s.bound[0];
        const by = y - s.bound[1];
        const bz = z - s.bound[2];
        if (bx * bx + by * by + bz * bz > gap * gap) continue;
      }
      const e = s.distance(x, y, z);
      d = s.carve ? -smin(-d, e, s.blend || 1e-6) : smin(d, e, s.blend || 1e-6);
    }
    return d - this.offset(x, y, z);
  };
}

export type RawMesh = { positions: number[]; normals: number[]; indices: number[] };

/** Naive surface nets: one vertex in every cell the surface crosses, so triangles come out even. */
export const mesh = (solid: Solid, min: Vec3, max: Vec3, cell: number): RawMesh => {
  const n = [0, 1, 2].map((i) => Math.ceil((max[i]! - min[i]!) / cell) + 1) as Vec3;
  const [nx, ny, nz] = n;
  const field = new Float32Array(nx * ny * nz).fill(1);
  const at = (x: number, y: number, z: number) => x + nx * (y + ny * z);
  // Coarse blocks far from the surface are skipped.
  const B = 6;
  const reach = B * cell * 0.92 + cell * 2;
  for (let bz = 0; bz < nz; bz += B)
    for (let by = 0; by < ny; by += B)
      for (let bx = 0; bx < nx; bx += B) {
        const h = (B * cell) / 2;
        const d = solid.distance(min[0] + bx * cell + h, min[1] + by * cell + h, min[2] + bz * cell + h);
        const far = Math.abs(d) > reach * 1.35;
        for (let z = bz; z < Math.min(nz, bz + B); z++)
          for (let y = by; y < Math.min(ny, by + B); y++)
            for (let x = bx; x < Math.min(nx, bx + B); x++)
              field[at(x, y, z)] = far ? d : solid.distance(min[0] + x * cell, min[1] + y * cell, min[2] + z * cell);
      }
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const ids = new Int32Array(field.length).fill(-1);
  const grad = (x: number, y: number, z: number): Vec3 => {
    const e = 0.0012;
    const gx = solid.distance(x + e, y, z) - solid.distance(x - e, y, z);
    const gy = solid.distance(x, y + e, z) - solid.distance(x, y - e, z);
    const gz = solid.distance(x, y, z + e) - solid.distance(x, y, z - e);
    const l = Math.hypot(gx, gy, gz) || 1;
    return [gx / l, gy / l, gz / l];
  };
  for (let z = 0; z < nz - 1; z++)
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let count = 0;
        const v = (i: number) => field[at(x + (i & 1), y + ((i >> 1) & 1), z + (i >> 2))]!;
        for (let i = 0; i < 8; i++)
          for (const bit of [1, 2, 4]) {
            if (i & bit) continue;
            const a = v(i);
            const b = v(i | bit);
            if (a < 0 === b < 0) continue;
            const t = a / (a - b);
            sx += (i & 1) + (bit === 1 ? t : 0);
            sy += ((i >> 1) & 1) + (bit === 2 ? t : 0);
            sz += (i >> 2) + (bit === 4 ? t : 0);
            count++;
          }
        if (!count) continue;
        let p: Vec3 = [
          min[0] + (x + sx / count) * cell, min[1] + (y + sy / count) * cell, min[2] + (z + sz / count) * cell,
        ];
        // Settle onto the true surface, which averaging rounds off.
        for (let i = 0; i < 2; i++) {
          const g = grad(...p);
          const d = Math.max(-cell / 2, Math.min(cell / 2, solid.distance(...p)));
          p = [p[0] - g[0] * d * 0.9, p[1] - g[1] * d * 0.9, p[2] - g[2] * d * 0.9];
        }
        ids[at(x, y, z)] = positions.length / 3;
        positions.push(...p);
        normals.push(...grad(...p));
      }
  for (let z = 1; z < nz - 1; z++)
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const a = field[at(x, y, z)]! < 0;
        const quad = (b: boolean, i0: number, i1: number, i2: number, i3: number) => {
          if (a === b) return;
          const q = a ? [i0, i1, i2, i3] : [i3, i2, i1, i0];
          const [p0, p1, p2, p3] = q.map((i) => ids[i]!) as [number, number, number, number];
          if (p0 < 0 || p1 < 0 || p2 < 0 || p3 < 0) return;
          indices.push(p0, p1, p2, p0, p2, p3);
        };
        quad(field[at(x + 1, y, z)]! < 0, at(x, y - 1, z - 1), at(x, y, z - 1), at(x, y, z), at(x, y - 1, z));
        quad(field[at(x, y + 1, z)]! < 0, at(x - 1, y, z - 1), at(x - 1, y, z), at(x, y, z), at(x, y, z - 1));
        quad(field[at(x, y, z + 1)]! < 0, at(x - 1, y - 1, z), at(x, y - 1, z), at(x, y, z), at(x - 1, y, z));
      }
  return { positions, normals, indices };
};
