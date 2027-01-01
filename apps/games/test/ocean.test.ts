import assert from "node:assert/strict";
import { test } from "node:test";
import { STEP } from "@haffi/engine/sim/board";
import { Ocean } from "../src/surf/ocean.ts";
import { HANDS_OFF, Surfer, type Controls } from "../src/surf/surfer.ts";
import { BREAKS, waveFor } from "../src/surf/location.ts";

const paddle = (ocean: Ocean, seconds: number, input: Partial<Controls> = {}) => {
  const controls = { ...HANDS_OFF, ...input };
  for (let i = 0; i < seconds / STEP; i++) {
    const caught = ocean.step(STEP, controls);
    if (caught) return caught;
  }
};

test("paddle both ways along and across crests without automatically catching one", () => {
  const ocean = new Ocean(6, 11);
  const first = ocean.next.index;
  for (const sign of [1, -1]) {
    const { x, z } = ocean;
    paddle(ocean, 7, { steer: sign });
    assert.ok(sign * (x - ocean.x) > 20);
    paddle(ocean, 7, { pace: sign });
    assert.ok(sign * (z - ocean.z) > 20);
  }
  assert.ok(ocean.next.index > first + 3);
  assert.equal(ocean.caught, 0);
  assert.equal(ocean.frame.paddling, true);
});

for (const name of BREAKS) {
  test(`${name} skip a crest, catch another and paddle out again at the end of the ride`, () => {
    const wave = waveFor(name);
    const { height, celerity } = wave.options;
    const ocean = new Ocean(height, celerity);
    paddle(ocean, 1.6);
    assert.equal(ocean.frame.ready, true);
    paddle(ocean, 0.15, { press: true });
    paddle(ocean, 2);
    assert.equal(ocean.caught, 0);
    assert.equal(ocean.next.index, 1);
    const first = paddle(ocean, 9, { press: true });
    assert.ok(first && first.index === 1);
    assert.equal(ocean.frame.paddling, false);
    wave.fit(first.height, ocean.x);
    const rider = new Surfer(wave);
    rider.restart();
    for (let i = 0; i < 5 / STEP; i++) {
      wave.setTime(wave.time + STEP);
      rider.step(STEP, HANDS_OFF);
      ocean.step(STEP, HANDS_OFF);
    }
    assert.equal(rider.lost, undefined);
    ocean.paddle(rider.board.position);
    assert.equal(ocean.x, rider.board.position[0]);
    assert.ok(ocean.x > 30);
    assert.ok(ocean.frame.distance > 30);
    const second = paddle(ocean, 10, { press: true });
    assert.ok(second && second.index > first.index);
    assert.notEqual(second.height, first.height);
    assert.equal(ocean.caught, 2);
    wave.fit();
    assert.equal(wave.options.height, height);
    assert.equal(wave.options.celerity, celerity);
  });
}
