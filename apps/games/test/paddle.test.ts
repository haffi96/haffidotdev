import assert from "node:assert/strict";
import { test } from "node:test";
import { add, dot, length, normalize, qAxis, qRotate, sub } from "@haffi/engine/math";
import { CAST } from "@haffi/engine/rider/cast";
import { jointIndex, Pose, skeletonFor } from "@haffi/engine/rider/skeleton";
import { paddle } from "../src/kayak/paddle.ts";
import { Kayak } from "../src/kayak/physics.ts";

test("all riders keep both grips through strokes, reverse strokes and rolls in either direction", () => {
  const frame = new Kayak().frame();
  for (const { build, style } of Object.values(CAST)) {
    const pose = new Pose(skeletonFor(build), style);
    for (const side of [1, -1]) {
      for (const move of ["drive", "reverse", "brace"]) {
        const rolling = move === "brace";
        for (let i = 0; i <= 80; i++) {
          const phase = i / 80;
          const bank = rolling ? side * phase * 2 * Math.PI : .17;
          const shaft = paddle(pose, {
            ...frame, position: [2, -12, 316], bank, rotation: qAxis([0, 0, 1], bank),
            left: side > 0 && !rolling ? phase : -1, right: side < 0 && !rolling ? phase : -1,
            back: move === "reverse", rolling,
          })[1]!;
          for (const label of ["L", "R"]) {
            const wrist = pose.position[jointIndex("hand" + label)]!;
            const elbow = pose.position[jointIndex("foreArm" + label)]!;
            const grip = add(shaft.position, qRotate(shaft.rotation, [(label === "L" ? 1 : -1) * .322 * build.height, 0, 0]));
            const hand = sub(grip, wrist);
            assert.ok(length(hand) < .092 * build.height, "shaft left the palm");
            const arm = normalize(sub(wrist, elbow));
            assert.ok(dot(arm, normalize(hand)) > (rolling ? .31 : .69), "wrist bent backwards");
          }
        }
      }
    }
  }
});

test("the powered blade enters the water, the other clears it, then both return to neutral", () => {
  const frame = new Kayak().frame();
  const pose = new Pose(skeletonFor(CAST.woman.build));
  for (const side of [1, -1]) {
    for (const back of [false, true]) {
      const tip = (phase: number, blade: number) => {
        const shaft = paddle(pose, { ...frame, left: side > 0 ? phase : -1, right: side < 0 ? phase : -1, back })[1]!;
        return sub(add(shaft.position, qRotate(shaft.rotation, [blade, 0, 0])), frame.position);
      };
      assert.ok(tip(.4, side)[1] < -.1);
      assert.ok(tip(.4, -side)[1] > .7);
      assert.ok((tip(.6, side)[2] - tip(.29, side)[2]) * (back ? 1 : -1) > .25);
      assert.deepEqual(tip(1, side), tip(0, side));
    }
  }
});

test("beginning a roll during a stroke carries the same blade into the brace", () => {
  const pose = new Pose(skeletonFor(CAST.woman.build));
  const boat = new Kayak();
  const input = { left: true, right: false, back: false, roll: false };
  boat.step(.21, input);
  const tip = () => {
    const shaft = paddle(pose, boat.frame())[1]!;
    return add(shaft.position, qRotate(shaft.rotation, [1, 0, 0]));
  };
  const previous = tip();
  boat.step(1 / 120, { ...input, roll: true });
  assert.ok(length(sub(tip(), previous)) < .08);
  boat.step(.7, input);
  assert.equal(boat.frame().left, -1);
});
