import { blendClip } from "@haffi/engine/animation";
import { add, cross, dot, mad, normalize, qAxis, qBasis, qMul, qRotate, scale, smoothstep, sub, type Quat, type Vec3 } from "@haffi/engine/math";
import { reach } from "@haffi/engine/rider/ride";
import { jointIndex, type Pose } from "@haffi/engine/rider/skeleton";
import { brace, reverse, stroke } from "./actions.ts";
import type { KayakFrame } from "./physics.ts";

const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
const chest = jointIndex("chest"), head = jointIndex("head");
const arms = (["L", "R"] as const).map(side => ({
  sign: side === "L" ? 1 : -1,
  clavicle: jointIndex("clavicle" + side), upper: jointIndex("upperArm" + side),
  elbow: jointIndex("foreArm" + side), wrist: jointIndex("hand" + side),
  fingers: ["index", "middle", "ring", "little", "thumb"].map(name =>
    [jointIndex(name + "1" + side), jointIndex(name + "2" + side)] as const),
  thigh: jointIndex("thigh" + side), shin: jointIndex("shin" + side),
  foot: jointIndex("foot" + side), toes: jointIndex("toes" + side),
}));

export type Fitting = { position: Vec3; rotation: Quat };

/** The shaft drives both hands, with separate IK at each shoulder.
 * All fitting coordinates are in the same world space as the skeleton.
 * `seated` is for a camera at the eyes. It paddles at a lower angle, so that the upper hand passes under the
 * view down the river, with the blades in the same water at the same moment. Braces stay small, or an arm
 * would sweep through the eyes. */
export function paddle(pose: Pose, s: KayakFrame, seated = false): Fitting[] {
  const h = pose.skeleton.height;
  const dir = s.right >= 0 ? -1 : 1;
  const phase = Math.max(s.left, s.right, 0);
  const bank = s.bank / (2 * Math.PI);
  const roll = s.rolling || s.capsized ? Math.min(1, Math.abs(bank)) : 0;
  const braceWeight = smoothstep(.045, .2, Math.min(roll, 1 - roll)) * (seated ? .35 : 1);
  const a = { x: 0, y: 0, z: 0, dip: 0, yaw: 0, feather: 0, turn: 0, lean: 0, bend: 0 };
  const action = s.back ? reverse : stroke;
  // Mirror the stroke before mixing in the independent righting movement.
  blendClip(a, action, phase, 1 - braceWeight, true);
  for (const key of ["x", "dip", "yaw", "turn", "bend"] as const) a[key] *= dir;
  if (braceWeight > 0) {
    const b = { x: 0, y: 0, z: 0, dip: 0, yaw: 0, feather: 0, turn: 0, lean: 0, bend: 0 };
    blendClip(b, brace, roll, braceWeight, true);
    for (const key of ["x", "dip", "yaw", "turn", "bend"] as const) b[key] *= Math.sign(bank);
    for (const key of Object.keys(a) as (keyof typeof a)[]) a[key] += b[key];
  }
  if (seated) {
    a.x *= .88; a.dip *= .74; a.z += .012;
    // At rest the shaft lies across the bottom of the picture.
    a.y += .035 - .21 * Math.min(.5, Math.abs(a.dip));
    a.lean = .13 + (a.lean - .13) * .7; a.turn -= a.dip * .32;
  }
  // Breathe through consecutive strokes so stopping never pops into an idle pose.
  const breath = Math.sin(s.elapsed * 2.28) * (1 - braceWeight);
  a.lean += .015 * breath;
  a.y += .007 * breath;
  const local = (v: Vec3) => qRotate(s.rotation, v);
  const turn = (yaw: number, lean: number, bend: number) =>
    qMul(s.rotation, qMul(qAxis(Y, yaw), qMul(qAxis(Z, bend), qAxis(X, lean))));
  pose.position[0] = add(s.position, local([0, .082, -.16]));
  pose.rotation[0] = s.rotation;
  pose.set(jointIndex("spine"), turn(a.turn * .35, a.lean * .65, a.bend * .5));
  pose.set(chest, turn(a.turn, a.lean, a.bend));
  pose.set(jointIndex("neck"), turn(a.turn * .6, a.lean * .6, a.bend));
  pose.set(head, turn(a.turn * .24, a.lean * .36, a.bend * .54));
  for (let i = 1; i <= 3; i++) pose.set(head + i, pose.rotation[head]!);

  const shaft = turn(a.yaw, a.feather, -a.dip);
  const axis = qRotate(shaft, X);
  const centre = add(s.position, local([a.x * h, .082 + (a.y - .082) * h, -.16 + (a.z + .195) * h]));
  for (const arm of arms) {
    const m = arm.sign;
    pose.bend(arm.thigh, qAxis(X, -1.65));
    pose.bend(arm.shin, qAxis(X, .054));
    pose.set(arm.foot, qMul(s.rotation, qAxis(X, -.65)));
    pose.set(arm.toes, pose.rotation[arm.foot]!);
    pose.bend(arm.clavicle, qAxis(Y, -m * .16));
    pose.follow(arm.upper);
    const grip = mad(centre, axis, m * .322 * h);
    // A real grip pivots around the shaft. Aim at the grip first to
    // establish the elbow plane, then offset the wrist by a palm length.
    const pole = qRotate(pose.rotation[chest]!, [.63 * m, -1.04, -.42]);
    const solve = (target: Vec3) => reach(pose, arm.upper, arm.elbow, arm.wrist, target, pole, [-.1 * m, 0, -1]);
    solve(grip);
    const toGrip = sub(grip, pose.position[arm.elbow]!);
    const palm = normalize(mad(toGrip, axis, -dot(axis, toGrip)));
    const normal = cross(palm, axis);
    solve(mad(mad(grip, palm, -.072 * h), normal, .014 * h));
    // Palm over shaft, thumbs toward centre. Curl the fingers around the carbon tube.
    const thumb = scale(axis, -m);
    pose.rotation[arm.wrist] = qMul(qBasis(cross(palm, thumb), palm, thumb), qAxis(Z, m * 2.62));
    arm.fingers.forEach(([one, two], i) => {
      // The thumb comes round from below to close over the fingertips.
      pose.bend(one, i === 4 ? qMul(qAxis(X, .2), qMul(qAxis(Y, -.4 * m), qAxis(Z, -.9 * m))) : qAxis(Z, -1.1 * m));
      pose.bend(two, i === 4 ? qAxis([-.12, .66 * m, .74 * m], .8) : qAxis(Z, -1.44 * m));
    });
  }
  return [s, { position: centre, rotation: shaft }, ...[chest, head].map(i => ({ position: pose.position[i]!, rotation: pose.rotation[i]! }))];
}
