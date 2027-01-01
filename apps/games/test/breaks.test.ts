import assert from "node:assert/strict";
import { test } from "node:test";
import { STEP } from "@haffi/engine/sim/board";
import { BREAKS, BREAK_INFO, lookFor, waveFor } from "../src/surf/location.ts";
import { HANDS_OFF, Surfer, type Controls } from "../src/surf/surfer.ts";

for (const name of BREAKS) {
  test(`${name} can run across the flats, race out ahead, return and jump`, () => {
    const wave = waveFor(name);
    const { height } = BREAK_INFO[name];
    const { sun } = lookFor(name);
    assert.equal(wave.options.height, height);
    assert.deepEqual(wave.options.sun, [sun[2], sun[1]]);
    const surfer = new Surfer(wave);
    const start = () => {
      wave.setTime(20);
      surfer.restart();
    };
    const ride = (seconds: number, input: Partial<Controls>, watch?: () => void) => {
      const controls = { ...HANDS_OFF, ...input };
      for (let i = 0; i < seconds / STEP; i++) {
        wave.setTime(wave.time + STEP);
        surfer.step(STEP, controls);
        assert.equal(surfer.lost, undefined, `lost at ${wave.time}`);
        watch?.();
      }
    };

    start();
    ride(3, { steer: -1 });
    assert.ok(surfer.board.position[2] > height * 1.2, "outside the lip");
    assert.ok(surfer.board.contact.u < 26, "beyond the trough");
    assert.equal(surfer.covered, false);
    ride(1.5, { steer: 1 });
    ride(1.5, {});
    assert.ok(surfer.board.contact.u > 32, "back on the wave");

    start();
    ride(8, { pace: 1 });
    assert.ok(surfer.board.contact.phase < -1.9, "out on the shoulder");
    ride(12, { pace: -1 });
    assert.ok(surfer.barrel > 0.5, "back inside the barrel");

    start();
    ride(5, { pace: -1 });
    let top = 0;
    const jump = () => {
      if (surfer.sent) top = Math.max(top, surfer.board.position[1]);
    };
    ride(1.6, { steer: 1, press: true }, jump);
    ride(9, {}, jump);
    assert.ok(top > height * 0.9, `jump reached ${top} metres`);
    assert.ok(surfer.board.afloat, "landed");
  });
}
