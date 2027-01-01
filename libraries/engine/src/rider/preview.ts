import { add, qAxis, qMul, type Vec3 } from "../math.ts";
import type { View } from "../renderer.ts";
import { BOARD_LENGTH } from "./board.ts";
import type { Rider } from "./rider.ts";
import { JOINTS, PARENT, type Pose } from "./skeleton.ts";

const up: Vec3 = [0, 1, 0];
const pitch: Vec3 = [1, 0, 0];
const roll: Vec3 = [0, 0, 1];

/** Relax the bind pose, with the hands beside the hips and a little room
 * between the feet. Turn in place so adjacent equipment stays visible. */
export function standingPose(pose: Pose, base: Vec3, yaw: number, time: number) {
  const breath = Math.sin(time * 1.9);
  pose.position[0] = add(base, pose.skeleton.bind[0]!);
  pose.rotation[0] = qAxis(up, yaw);
  for (let i = 1; i < JOINTS.length; i++) {
    const joint = JOINTS[i]!;
    const side = joint.endsWith("L") ? 1 : -1;
    if (joint.startsWith("upperArm")) {
      pose.bend(i, qMul(qAxis(pitch, 0.2 + side * 0.035), qAxis(roll, -side * (0.465 + breath * 0.012))));
    } else if (joint.startsWith("foreArm")) {
      pose.bend(i, qMul(qAxis(pitch, -0.46 - side * 0.12), qAxis(roll, -side * 0.28)));
    } else if (joint.startsWith("hand")) {
      pose.bend(i, qAxis(up, side * 0.24));
    } else if (/^(index|middle|ring|little)/.test(joint)) {
      pose.bend(i, qAxis(roll, -side * (joint.startsWith("index") ? 0.2 : 0.34)));
    } else if (joint.startsWith("thigh")) {
      pose.bend(i, qMul(qAxis(pitch, -side * 0.1), qAxis(roll, side * 0.05 - 0.04)));
    } else if (joint.startsWith("foot")) {
      pose.set(i, qAxis(up, yaw + side * 0.19));
    } else if (joint === "chest") {
      pose.bend(i, qMul(qAxis(pitch, 0.012 * breath), qAxis(roll, 0.04)));
    } else if (joint === "head") {
      pose.bend(i, qAxis(up, -0.19));
    } else {
      pose.set(i, pose.rotation[PARENT[i]!]!);
    }
  }
}

/** Both items face the camera, with the whole deck visible down to the tail. */
export function previewKit(rider: Pick<Rider, "pose" | "board" | "light">, turn: number, time: number, aspect: number): View {
  standingPose(rider.pose, [-0.32, 0, 0], turn + 0.34, time);
  rider.board = {
    position: [0.42, BOARD_LENGTH / 2, 0],
    rotation: qMul(qAxis(up, Math.PI + turn - 0.16), qAxis(pitch, -Math.PI / 2)),
  };
  rider.light = { sky: 1, sun: 0.95, wet: 0.18 };
  // Leave room at both rails, even in a narrow split-screen window.
  const halfHeight = Math.max(1.09, 0.83 / aspect);
  return { eye: [0, 1.36, 5], target: [0, 0.96, 0], fov: 2 * Math.atan(halfHeight / 5) };
}
