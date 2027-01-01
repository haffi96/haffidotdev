/** A shortboard: outline, rocker, foil and fins. Nose towards +Z, deck up, origin at the centre of the deck. */
import { lerp, smoothstep, type Vec3 } from "../math.ts";
import { PART, type RiderMesh } from "./mesh.ts";

export type BoardMesh = Pick<RiderMesh, "positions" | "normals" | "joints" | "weights" | "paint" | "indices">;

export const BOARD_LENGTH = 1.86;
/** The board is skinned to one extra joint after the rider's own. */
export const boardMesh = (joint: number): BoardMesh => {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const L = BOARD_LENGTH / 2;
  const width = (t: number) => {
    const nose = Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, t), 2.5)), 0.72);
    const tail = lerp(1, 0.6, smoothstep(0, -1, t)) * Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, -t), 14)), 0.5);
    return 0.243 * (t > 0 ? nose : tail);
  };
  const rocker = (t: number) => 0.125 * Math.pow(Math.max(0, t), 2.6) + 0.052 * Math.pow(Math.max(0, -t), 2.4);
  const thick = (t: number) => 0.062 * Math.pow(Math.max(0, 1 - Math.abs(t) ** 3.2), 0.6) + 0.007;
  const rings = 56;
  const around = 28;
  const point = (i: number, j: number): Vec3 => {
    const t = Math.sin(((i / rings) * 2 - 1) * (Math.PI / 2) * 0.998);
    const a = (j / around) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const x = Math.sign(c) * Math.pow(Math.abs(c), 0.62) * width(t);
    const h = thick(t);
    // Domed deck, flatter bottom, rails tucked low.
    const y = s > 0 ? Math.pow(s, 0.75) * h * 0.55 : -Math.pow(-s, 0.55) * h * 0.45;
    return [x, y + rocker(t) - 0.55 * thick(0), t * L];
  };
  const push = (p: Vec3, n: Vec3) => {
    positions.push(...p);
    normals.push(...n);
    return positions.length / 3 - 1;
  };
  const cross = (a: Vec3, b: Vec3, c: Vec3): Vec3 => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: Vec3 = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  for (let i = 0; i <= rings; i++)
    for (let j = 0; j <= around; j++) {
      const p = point(i, j);
      const a = point(Math.max(0, i - 1), j);
      const b = point(Math.min(rings, i + 1), j);
      const c = point(i, j - 0.5);
      const d = point(i, j + 0.5);
      const n = cross([0, 0, 0], [b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - c[0], d[1] - c[1], d[2] - c[2]]);
      const out = n[0] * p[0] + n[1] * Math.sin((j / around) * Math.PI * 2) < 0 ? -1 : 1;
      push(p, [n[0] * out, n[1] * out, n[2] * out]);
    }
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < around; j++) {
      const a = i * (around + 1) + j;
      indices.push(a, a + around + 1, a + 1, a + 1, a + around + 1, a + around + 2);
    }
  // Three fins: a swept blade each, two at the sides toed in.
  for (const [x, z, size] of [[0, -0.8, 0.105], [0.135, -0.63, 0.1], [-0.135, -0.63, 0.1]] as const) {
    const base = -0.045 + rocker(z / L) * 0.8;
    const steps = 8;
    for (const side of [1, -1]) {
      const first = positions.length / 3;
      for (let k = 0; k <= steps; k++) {
        const h = k / steps;
        const lead = z + 0.055 - 0.085 * h ** 1.5;
        const trail = z - 0.055 - 0.062 * h ** 2.4;
        const lean = x ? Math.sign(x) * h * 0.012 : 0;
        const y = base - h * size;
        push([x + lean + 0.003 * side * (1 - h), y, lerp(lead, trail, 0.0)], [side, 0, 0.2]);
        push([x + lean, y, h === 1 ? lead : trail], [side, 0, -0.2]);
      }
      for (let k = 0; k < steps; k++) {
        const a = first + k * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  // Triangles must face the way their normals do, because the back of each one is not drawn.
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.slice(i, i + 3) as [number, number, number];
    const at = (list: number[], v: number) => list.slice(v * 3, v * 3 + 3) as Vec3;
    const face = cross(at(positions, a), at(positions, b), at(positions, c));
    const facing = [a, b, c].reduce((sum, v) => sum + face.reduce((q, k, axis) => q + k * at(normals, v)[axis]!, 0), 0);
    if (facing < 0) [indices[i + 1], indices[i + 2]] = [c, b];
  }
  const n = positions.length / 3;
  const joints = new Uint8Array(n * 4);
  const weights = new Uint8Array(n * 4);
  const paint = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    joints[i * 4] = joint;
    weights[i * 4] = 255;
    paint[i * 4] = PART.board;
    paint[i * 4 + 1] = 255;
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), joints, weights, paint, indices: new Uint32Array(indices) };
};
