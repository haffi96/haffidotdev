import assert from "node:assert/strict";
import { test } from "node:test";
import { dot, length, qRotate, scale, smoothstep, sub, type Vec3 } from "../src/math.ts";
import { CAST } from "../src/rider/cast.ts";
import { Arms, paddleOnBoard, popUp, standOnBoard, type Stance } from "../src/rider/ride.ts";
import { jointIndex, Pose, skeletonFor } from "../src/rider/skeleton.ts";

const stance: Stance = {
  board: [0, 0, 0], boardRotation: [0, 0, 0, 1], up: [0, 1, 0], side: 1,
  crouch: 0.3, lean: 0, look: [0, 1, 10], trail: undefined, time: 0,
};

test("both riders keep elbows outside the ribs and wrists on their own side through a carve", () => {
  for (const { build } of Object.values(CAST)) {
    for (const side of [1, -1] as const) {
      const pose = new Pose(skeletonFor(build));
      const arms = new Arms();
      arms.dt = 1 / 60;
      const at = (name: string) => pose.position[jointIndex(name)]!;
      for (let i = 0; i < 180; i++) {
        const time = i * arms.dt;
        const lean = Math.sin(time * 3);
        standOnBoard(pose, { ...stance, time, side, arms, lean, crouch: 0.5 + 0.5 * Math.cos(time * 2) });
        const left = qRotate(pose.rotation[jointIndex("chest")]!, [1, 0, 0]);
        for (const s of ["L", "R"]) {
          const outward = scale(left, s === "L" ? 1 : -1);
          const shoulder = at("upperArm" + s);
          const elbow = at("foreArm" + s);
          const wrist = at("hand" + s);
          assert.ok(dot(sub(elbow, shoulder), outward) > 0.03);
          assert.ok(dot(sub(wrist, at("chest")), outward) > 0.16);
          const span = length(sub(elbow, shoulder)) + length(sub(wrist, elbow));
          const reach = length(sub(wrist, shoulder)) / span;
          assert.ok(reach > 0.7 && reach < 0.98);
        }
      }
    }
  }
});

test("travelling down the wave does not pull hands behind the shoulders", () => {
  const pose = new Pose(skeletonFor(CAST.woman.build));
  const arms = new Arms();
  arms.dt = 1 / 30;
  const wrist = (board: Vec3) => {
    standOnBoard(pose, { ...stance, arms, board });
    return sub(pose.position[jointIndex("handR")]!, board);
  };
  const start = wrist([0, 0, 0]);
  for (let i = 1; i <= 30; i++) assert.ok(length(sub(wrist([i * 0.38, 0, 0]), start)) < 1e-6);
});

test("paddling alternates hands in the water and keeps both wrists outside the rails", () => {
  for (const { build } of Object.values(CAST)) {
    const pose = new Pose(skeletonFor(build));
    for (let step = 0; step < 64; step++) {
      paddleOnBoard(pose, stance.board, stance.boardRotation, step * Math.PI / 32, 1);
      const l = pose.position[jointIndex("handL")]!;
      const r = pose.position[jointIndex("handR")]!;
      assert.ok(l[0] > 0.21 && r[0] < -0.21);
      if (step === 16) assert.ok(l[1] < -0.06 && r[1] > 0.2);
      if (step === 48) assert.ok(r[1] < -0.06 && l[1] > 0.2);
    }
  }
});

test("pop-up continues either stroke, plants both hands, then lands in the riding stance", () => {
  const joints = ["head", "handL", "handR", "footL", "footR"].map(jointIndex);
  for (const { build } of Object.values(CAST)) {
    const pose = new Pose(skeletonFor(build));
    const prone = new Pose(pose.skeleton);
    for (let phase = 0; phase < 2 * Math.PI; phase += Math.PI / 4) {
      paddleOnBoard(pose, stance.board, stance.boardRotation, phase, 0.9);
      for (let i = 0; i <= 58; i++) {
        const t = i / 60;
        const brace = smoothstep(0, 0.26, t);
        const previous = [...pose.position];
        paddleOnBoard(prone, stance.board, stance.boardRotation, phase + t * 6, 0.9 * (1 - brace), brace);
        standOnBoard(pose, stance);
        popUp(pose, prone, stance.boardRotation, t / 0.96);
        for (const joint of joints) {
          const step = length(sub(pose.position[joint]!, previous[joint]!));
          assert.ok(step < (i === 0 ? 1e-6 : 0.1), `joint ${joint} moved ${step} m at frame ${i}`);
        }
        if (i >= 17 && i <= 24) {
          for (const side of ["L", "R"]) {
            const hand = pose.position[jointIndex("hand" + side)]!;
            const finger = pose.position[jointIndex("middle2" + side)]!;
            assert.ok(hand[1] < 0.075 && finger[1] > 0 && finger[1] < hand[1]);
          }
        }
      }
    }
  }
});
