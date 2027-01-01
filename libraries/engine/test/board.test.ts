import assert from "node:assert/strict";
import { test } from "node:test";
import { dot, mad, sub } from "../src/math.ts";
import { Board, STEP } from "../src/sim/board.ts";
import { Breaker } from "../src/surface/breaker.ts";

const wave = () => new Breaker({ height: 6, celerity: 11, throwDistance: 1.05, peel: 9, phaseLength: 9, sun: [-0.8, 0.3] });

test("a board dropped from above settles onto the water", () => {
  const w = wave();
  w.setTime(20);
  const b = new Board(w, -1, 34);
  b.position = [b.position[0], b.position[1] + 1.5, b.position[2]];
  for (let i = 0; i < 360; i++) {
    w.setTime(20 + i * STEP);
    b.step(STEP, { turn: 0, drag: 1, crouch: 0.3, spin: 0, flip: 0, tuck: false });
    assert.ok(b.position.every(Number.isFinite));
  }
  assert.ok(Math.abs(b.height) < 0.12, `rests ${b.height.toFixed(3)} m from the surface`);
});

test("a sideways skid separates flow over the fin, then grip returns gradually", () => {
  const w = wave();
  w.setTime(20);
  const b = new Board(w, -1, 34);
  const tick = () => {
    w.setTime(w.time + STEP);
    b.step(STEP, { turn: 0, drag: 1, crouch: 0.3, spin: 0, flip: 0, tuck: false });
  };
  for (let i = 0; i < 90; i++) tick();
  assert.equal(b.stall, 0);
  b.velocity = mad(b.velocity, b.left, 9);
  b.rider.velocity = mad(b.rider.velocity, b.left, 9);
  tick();
  const skid = b.stall;
  assert.ok(skid > 0.2 && b.slip > 3);
  tick();
  assert.ok(b.stall > 0 && b.stall < skid);
  for (let i = 0; i < 60; i++) tick();
  assert.ok(b.stall < 0.02 && Math.abs(b.slip) < 0.5 && b.manned);
});

test("airborne boards have no wet patches and measure impact relative to moving water", () => {
  const w = wave();
  w.setTime(20);
  const b = new Board(w, -1, 34);
  b.launch([9, 4, 0]);
  for (let i = 0; i < 480 && b.airborne; i++) {
    w.setTime(w.time + STEP);
    const velocity = b.velocity;
    b.step(STEP, { turn: 0, drag: 1, crouch: 0.3, spin: 0, flip: 0, tuck: false });
    if (b.airborne) assert.equal(b.wet, 0);
    else {
      const { normal, flow } = b.contact;
      assert.ok(Math.abs(b.impact - dot(sub(flow, velocity), normal)) < 1e-6);
    }
  }
  assert.ok(!b.airborne && b.impact > 0);
});
