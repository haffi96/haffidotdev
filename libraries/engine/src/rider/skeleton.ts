/** One skeleton for every rider and every sport. Metres, Y up, facing +Z, the rider's left is +X. */
import { add, qMul, qRotate, scale, sub, type Quat, type Vec3 } from "../math.ts";
import type { RidingStyle } from "./cast.ts";

const arm: Vec3 = [0.66, -0.75, 0.02];
const along = (from: Vec3, d: Vec3, l: number): Vec3 => add(from, scale(d, l));

type Joint = { name: string; parent: string; at: Vec3 };
const joints: Joint[] = [
  { name: "hips", parent: "", at: [0, 0.955, 0] },
  { name: "spine", parent: "hips", at: [0, 1.075, -0.004] },
  { name: "chest", parent: "spine", at: [0, 1.225, -0.012] },
  { name: "neck", parent: "chest", at: [0, 1.452, -0.024] },
  { name: "head", parent: "neck", at: [0, 1.545, -0.006] },
  { name: "tail1", parent: "head", at: [0, 1.69, -0.105] },
  { name: "tail2", parent: "tail1", at: [0, 1.655, -0.185] },
  { name: "tail3", parent: "tail2", at: [0, 1.575, -0.235] },
];
const FINGERS = ["index", "middle", "ring", "little"] as const;

for (const side of [1, -1]) {
  const s = side > 0 ? "L" : "R";
  const m = (v: Vec3): Vec3 => [v[0] * side, v[1], v[2]];
  const shoulder: Vec3 = [0.158, 1.412, -0.018];
  const elbow = along(shoulder, arm, 0.272);
  const wrist = along(elbow, arm, 0.248);
  joints.push(
    { name: `clavicle${s}`, parent: "chest", at: m([0.028, 1.408, 0.0]) },
    { name: `upperArm${s}`, parent: `clavicle${s}`, at: m(shoulder) },
    { name: `foreArm${s}`, parent: `upperArm${s}`, at: m(elbow) },
    { name: `hand${s}`, parent: `foreArm${s}`, at: m(wrist) },
  );
  // Palm faces the thigh, thumb forward: the fingers fan out along z.
  FINGERS.forEach((finger, i) => {
    const z = 0.029 - i * 0.0195;
    const knuckle = add(along(wrist, arm, 0.083 - Math.abs(i - 1) * 0.004), [0, 0, z]);
    const long = [0.041, 0.045, 0.042, 0.033][i]!;
    joints.push(
      { name: `${finger}1${s}`, parent: `hand${s}`, at: m(knuckle) },
      { name: `${finger}2${s}`, parent: `${finger}1${s}`, at: m(along(knuckle, arm, long)) },
    );
  });
  const thumb = add(along(wrist, arm, 0.028), [-0.006, -0.004, 0.03]);
  joints.push(
    { name: `thumb1${s}`, parent: `hand${s}`, at: m(thumb) },
    { name: `thumb2${s}`, parent: `thumb1${s}`, at: m(add(thumb, [0.017, -0.026, 0.026])) },
    { name: `thigh${s}`, parent: "hips", at: m([0.088, 0.918, 0.0]) },
    { name: `shin${s}`, parent: `thigh${s}`, at: m([0.106, 0.492, 0.012]) },
    { name: `foot${s}`, parent: `shin${s}`, at: m([0.113, 0.082, -0.018]) },
    { name: `toes${s}`, parent: `foot${s}`, at: m([0.123, 0.022, 0.112]) },
  );
}

export const JOINTS = joints.map((j) => j.name);
export const BIND: Vec3[] = joints.map((j) => j.at);
export const jointIndex = (name: string) => {
  const i = JOINTS.indexOf(name);
  if (i < 0) throw new Error(`No joint called ${name}`);
  return i;
};
export const PARENT = joints.map((j) => (j.parent ? jointIndex(j.parent) : -1));

/** Where the shared joints sit in one rider's body. */
export type Skeleton = { height: number; bind: Vec3[]; offset: Vec3[] };
const ARM = /^(upperArm|foreArm|hand|index|middle|ring|little|thumb)/;
export const skeletonFor = (build: { height: number; shoulders: number }): Skeleton => {
  const bind = BIND.map((p, i): Vec3 =>
    scale(ARM.test(JOINTS[i]!) ? [p[0] + Math.sign(p[0]) * build.shoulders, p[1], p[2]] : p, build.height));
  return { height: build.height, bind, offset: bind.map((p, i) => (PARENT[i]! < 0 ? p : sub(p, bind[PARENT[i]!]!))) };
};

/** Joint rotations in the rider's own space, measured from the bind pose, and joint positions. */
export class Pose {
  readonly rotation: Quat[] = JOINTS.map(() => [0, 0, 0, 1]);
  readonly position: Vec3[];
  readonly skeleton: Skeleton;
  readonly style: RidingStyle;

  constructor(skeleton: Skeleton, style: RidingStyle = { compression: 0, turn: 1, reach: 1 }) {
    this.skeleton = skeleton;
    this.style = style;
    this.position = skeleton.bind.map((p) => [...p]);
  }

  /** Places a joint from its parent and gives it a rotation in rider space. */
  set(joint: number, rotation: Quat) {
    this.rotation[joint] = rotation;
    this.follow(joint);
  }
  /** Recomputes a joint's position from its parent. */
  follow(joint: number) {
    const parent = PARENT[joint]!;
    if (parent >= 0) this.position[joint] = add(this.position[parent]!, qRotate(this.rotation[parent]!, this.skeleton.offset[joint]!));
  }
  /** Rotates a joint relative to its parent. */
  bend(joint: number, local: Quat) {
    const parent = PARENT[joint]!;
    this.set(joint, parent < 0 ? local : qMul(this.rotation[parent]!, local));
  }
  /** Dual quaternions that carry bind-pose vertices to this pose. */
  write(out: Float32Array, at = 0) {
    for (let i = 0; i < JOINTS.length; i++) {
      const q = this.rotation[i]!;
      const t = sub(this.position[i]!, qRotate(q, this.skeleton.bind[i]!));
      const o = at + i * 8;
      out[o] = q[0]; out[o + 1] = q[1]; out[o + 2] = q[2]; out[o + 3] = q[3];
      out[o + 4] = 0.5 * (t[0] * q[3] + t[1] * q[2] - t[2] * q[1]);
      out[o + 5] = 0.5 * (-t[0] * q[2] + t[1] * q[3] + t[2] * q[0]);
      out[o + 6] = 0.5 * (t[0] * q[1] - t[1] * q[0] + t[2] * q[3]);
      out[o + 7] = -0.5 * (t[0] * q[0] + t[1] * q[1] + t[2] * q[2]);
    }
  }
}
