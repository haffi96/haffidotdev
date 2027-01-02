/** A rider's real clothes and limbs, for asking what a camera at the eyes would run into. */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { add, cross, dot, length, normalize, qRotate, scale, sub, type Vec3 } from "@haffi/engine/math";
import type { View } from "@haffi/engine/renderer";
import { decodeGlb, PART } from "@haffi/engine/rider/mesh";
import type { Pose } from "@haffi/engine/rider/skeleton";

const NEAR = 0.08;

/** Counts points of the body that the lens cuts through: closer than it can draw, and within its view. `thin` looks at one in that many. */
export const bodyOf = (name: string, thin = 4) => {
  const file = gunzipSync(readFileSync(new URL(`../public/people/${name}.glb.gz`, import.meta.url)));
  const mesh = decodeGlb(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  type Point = { at: Vec3; joints: number[]; weights: number[] };
  /** Points by the joint that moves them most, with how far from it they reach. */
  const limbs = new Map<number, { points: Point[]; reach: number }>();
  for (let i = 0; i < mesh.positions.length / 3; i += thin) {
    // The head is left out of the picture.
    if (mesh.paint[i * 4] === PART.head || mesh.paint[i * 4] === PART.eye) continue;
    const used = [0, 1, 2, 3].filter((k) => mesh.weights[i * 4 + k]! > 0).sort((a, b) => mesh.weights[i * 4 + b]! - mesh.weights[i * 4 + a]!);
    const point = { at: [...mesh.positions.subarray(i * 3, i * 3 + 3)] as Vec3, joints: used.map((k) => mesh.joints[i * 4 + k]!), weights: used.map((k) => mesh.weights[i * 4 + k]! / 255) };
    const joint = point.joints[0]!, limb = limbs.get(joint) ?? { points: [], reach: 0 };
    limb.points.push(point);
    limbs.set(joint, limb);
  }
  return (pose: Pose, { eye, target, up = [0, 1, 0], fov }: View, aspect: number) => {
    const ahead = normalize(sub(target, eye)), right = normalize(cross(ahead, up)), over = cross(right, ahead), tall = NEAR * Math.tan(fov / 2);
    const axes = pose.rotation.map((q) => ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((v) => qRotate(q, v)));
    let cut = 0;
    for (const [joint, limb] of limbs) {
      limb.reach ||= Math.max(...limb.points.map((p) => length(sub(p.at, pose.skeleton.bind[joint]!))));
      // Skip limbs well out of reach. The margin is for skin shared with the next joint.
      if (length(sub(pose.position[joint]!, eye)) > limb.reach + 0.3) continue;
      for (const { at, joints, weights } of limb.points) {
        let p: Vec3 = [0, 0, 0];
        joints.forEach((j, k) => {
          const v = sub(at, pose.skeleton.bind[j]!), [x, y, z] = axes[j]!;
          p = add(p, scale(add(pose.position[j]!, add(add(scale(x!, v[0]), scale(y!, v[1])), scale(z!, v[2]))), weights[k]!));
        });
        const d = sub(p, eye), far = dot(d, ahead);
        if (far > 0 && far < NEAR && Math.abs(dot(d, right)) < tall * aspect && Math.abs(dot(d, over)) < tall) cut++;
      }
    }
    return cut;
  };
};
