import assert from "node:assert/strict";
import { test } from "node:test";
import { blendClip } from "../src/animation.ts";
import { CAST } from "../src/rider/cast.ts";
import { standOnBoard, type BoardMotion, type Stance } from "../src/rider/ride.ts";
import { jointIndex, Pose, skeletonFor } from "../src/rider/skeleton.ts";

test("sample between frames, layer independent channels and hold the last key", () => {
  const out = { angle: 10, lift: 2 };
  const tilt = { fps: 30, tracks: { angle: [0, 15, 6] } };
  blendClip(out, tilt, 1 / 60, 0.5);
  assert.equal(out.angle, 13.75);
  blendClip(out, tilt, 0.75, 1, true);
  assert.equal(out.angle, 24.25);
  blendClip(out, tilt, 9);
  assert.deepEqual(out, { angle: 30.25, lift: 2 });
});

const stance: Stance = {
  board: [0, 0, 0], boardRotation: [0, 0, 0, 1], up: [0, 1, 0], side: 1,
  crouch: 0.55, lean: 0, look: [0, 1, 10], trail: undefined, time: 0,
};

test("lip compression precedes extension, landing responds to impact and both recover", () => {
  const pose = new Pose(skeletonFor(CAST.woman.build));
  const height = (motion?: BoardMotion) => {
    standOnBoard(pose, { ...stance, motion });
    return pose.position[jointIndex("hips")]![1];
  };
  const idle = height();
  assert.ok(height({ lip: 0.1 }) < idle - 0.05);
  assert.ok(height({ lip: 0.25 }) > idle + 0.06);
  assert.ok(height({ land: 0.1, impact: 1 }) < height({ land: 0.1, impact: 0.3 }) - 0.04);
  assert.equal(height({ lip: 0.7, air: 0.5, land: 0.6 }), idle);
});

test("board actions preserve both stances and reach opposite ends of the board", () => {
  for (const { build } of Object.values(CAST)) {
    for (const side of [1, -1] as const) {
      const pose = new Pose(skeletonFor(build));
      const at = (name: string) => pose.position[jointIndex(name)]!;
      const front = side === 1 ? "R" : "L";
      const back = side === 1 ? "L" : "R";
      standOnBoard(pose, { ...stance, side });
      const feet = [at("footL"), at("footR")];
      const foot = jointIndex("foot" + front);
      const rest = pose.rotation[foot];
      for (const trick of [-1, 1]) {
        standOnBoard(pose, { ...stance, side, crouch: 0.95, grab: 1, motion: { trick } });
        const finger = at("middle2" + (trick === 1 ? front : back));
        assert.ok(finger[2] * trick > 0.46 && finger[1] < 0.14);
        assert.ok(at("hand" + (trick === 1 ? back : front))[1] > 0.65);
        assert.deepEqual([at("footL"), at("footR")], feet);
      }
      standOnBoard(pose, { ...stance, side, motion: { kick: 0.26 } });
      assert.notDeepEqual(pose.rotation[foot], rest);
      assert.deepEqual([at("footL"), at("footR")], feet);
      standOnBoard(pose, { ...stance, side, motion: { kick: 1 } });
      assert.deepEqual(pose.rotation[foot], rest);
    }
  }
});

test("loading a turn and folding in flight keep the ankles planted and shins at bind length", () => {
  for (const { build } of Object.values(CAST)) {
    const pose = new Pose(skeletonFor(build));
    const at = (name: string) => pose.position[jointIndex(name)]!;
    const feet = () => [at("footL"), at("footR")];
    standOnBoard(pose, stance);
    const planted = feet();
    const height = at("hips")[1];
    for (const motion of [{ carve: -1 }, { carve: 1 }, { fold: 1 }]) {
      standOnBoard(pose, { ...stance, motion, up: [0.54, 0.8, 0.26] });
      assert.ok(at("hips")[1] < height);
      assert.deepEqual(feet(), planted);
      for (const side of ["L", "R"]) {
        const foot = at("foot" + side);
        const delta = at("shin" + side).map((x, i) => x - foot[i]!);
        const bind = pose.skeleton.offset[jointIndex("foot" + side)]!;
        assert.ok(Math.abs(Math.hypot(...delta) - Math.hypot(...bind)) < .001);
      }
    }
  }
});
