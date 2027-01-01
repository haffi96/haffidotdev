import assert from "node:assert/strict";
import { test } from "node:test";
import { dot, length, qAxis, qRotate, sub, type Vec3 } from "../src/math.ts";
import { boardRelease, kickflip } from "../src/sim/kickflip.ts";
import { Spring } from "../src/sim/spring.ts";

test("elastic camera response is independent of frame subdivision", () => {
  const a = new Spring(1.8, 6);
  const b = new Spring(1.8, 6);
  a.velocity = b.velocity = -4;
  a.step(1, 0.25);
  for (let i = 0; i < 30; i++) b.step(1, 1 / 120);
  assert.ok(a.value > 1);
  assert.ok(Math.abs(a.value - b.value) < 1e-10);
  assert.ok(Math.abs(a.velocity - b.velocity) < 1e-10);
  a.step(0, 2);
  assert.ok(Math.abs(a.value) < 0.001);
  a.reset();
  assert.equal(a.step(1, 0), 0);
});

test("the deck rolls beneath the feet and is caught in its original frame", () => {
  const origin: Vec3 = [4, 5, 6];
  const rotation = qAxis([1, 2, 3], 0.73);
  const up = qRotate(rotation, [0, 1, 0]);
  for (let i = 0; i <= 60; i++) {
    const { feet, board } = kickflip(origin, rotation, up, 0.055, i / 60);
    const normal = qRotate(board.rotation, [0, 1, 0]);
    const across = qRotate(board.rotation, [1, 0, 0]);
    const gap = dot(sub(feet, board.position), up);
    assert.ok(gap + 1e-8 >= Math.abs(dot(across, up)) * 0.27);
    if (i === 30) assert.ok(dot(normal, up) < -0.999);
    if (i === 0 || i === 60) {
      assert.ok(dot(normal, up) > 0.999);
      assert.ok(length(sub(origin, board.position)) < 1e-8);
      assert.deepEqual(feet, origin);
    }
  }
});

test("a shove rotates the nose and a tre adds a roll, both under lifted feet", () => {
  const origin: Vec3 = [1, 4, 9];
  const rotation = qAxis([-1, 1, 3], 0.95);
  const up = qRotate(rotation, [0, 1, 0]);
  const nose = qRotate(rotation, [0, 0, 1]);
  for (const kind of ["shove", "tre"] as const) {
    for (let i = 0; i <= 60; i++) {
      const { board, feet } = boardRelease(origin, rotation, up, 0.055, i / 60, kind);
      const deck = qRotate(board.rotation, [0, 1, 0]);
      const side = qRotate(board.rotation, [1, 0, 0]);
      const forward = qRotate(board.rotation, [0, 0, 1]);
      assert.ok(dot(sub(feet, board.position), up) + 1e-8 >= 0.27 * Math.abs(dot(side, up)));
      if (kind === "shove") assert.ok(dot(deck, up) > 0.999);
      if (i === 30) {
        assert.ok(dot(forward, nose) < -0.999);
        if (kind === "tre") assert.ok(dot(deck, up) < -0.999);
      }
      if (i === 0 || i === 60) {
        assert.ok(length(sub(origin, board.position)) < 1e-8);
        assert.ok(dot(forward, nose) > 0.999 && dot(deck, up) > 0.999);
      }
    }
  }
});

test("heel rotation reverses and the double catches after two complete rolls", () => {
  const up: Vec3 = [0, 1, 0];
  const deck = (kind: "heel" | "kick" | "double", phase: number) =>
    qRotate(boardRelease([0,0,0], [0,0,0,1], up, 0.055, phase, kind).board.rotation, up);
  assert.ok(deck("kick", 0.25)[0] * deck("heel", 0.25)[0] < 0);
  let inversions = 0;
  for (let i = 1; i <= 100; i++) {
    if (deck("double", (i-1)/100)[1] >= 0 && deck("double", i/100)[1] < 0) inversions++;
  }
  assert.equal(inversions, 2);
  assert.ok(deck("double", 1)[1] > 0.999);
});
