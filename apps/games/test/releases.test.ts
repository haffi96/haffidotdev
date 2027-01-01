import assert from "node:assert/strict";
import { test } from "node:test";
import { STEP } from "@haffi/engine/sim/board";
import { emeraldWave } from "../src/surf/location.ts";
import { Moves, type Move } from "../src/surf/moves.ts";
import { Surfer } from "../src/surf/surfer.ts";

const attempt = (hz: number, direction: number, steerUntil: number, vertical = 0) => {
  const wave = emeraldWave();
  wave.setTime(20);
  const surfer = new Surfer(wave);
  surfer.restart();
  const watch = new Moves();
  const moves: Move[] = [];
  let airborneRelease = false;
  for (let frame = 0; frame < 5 * hz; frame++) {
    const air = surfer.board.air;
    const launch = frame < 1.6 * hz;
    const steer = surfer.sent ? (air >= 0.1 && air < steerUntil ? direction : 0) : launch ? 1 : 0;
    const press = surfer.sent ? air >= 0.1 && air < 0.22 : launch;
    for (let k = 0; k < Math.round(1 / (hz * STEP)); k++) {
      wave.setTime(wave.time + STEP);
      surfer.step(STEP, { steer, pace: surfer.sent && press ? vertical : 0, press });
      if (surfer.kick < 1 && surfer.sent) airborneRelease = true;
      moves.push(...watch.watch(surfer, STEP));
    }
  }
  assert.ok(airborneRelease);
  assert.equal(surfer.lost, undefined);
  return moves.find((move) => move.type === "air");
};

test("the steering or jump finger can lift first without changing the board release", () => {
  for (const hz of [30, 120]) {
    for (const direction of [-1, 1]) {
      const move = attempt(hz, direction, direction === 1 ? 0.19 : 0.24);
      assert.ok(move && !move.kickflip && !move.grab);
      assert.equal(move.release, direction === 1 ? "360 Shove-it" : "Tre flip");
      assert.equal(move.halves, 0, "the board spin does not count as rider rotation");
    }
  }
});

test("a directional board release links with a rider spin", () => {
  const move = attempt(60, -1, 0.95);
  assert.ok(move && move.release === "Tre flip" && move.halves <= -2);
});

test("vertical taps flip the deck independently of the rider", () => {
  for (const hz of [30, 120]) {
    for (const sign of [1, -1]) {
      const move = attempt(hz, 0, 0, sign);
      assert.equal(move?.release, sign === 1 ? "Heelflip" : "Double kickflip");
      assert.equal(move?.flips, 0);
    }
  }
});
