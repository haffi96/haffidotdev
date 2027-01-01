import assert from "node:assert/strict";
import { test } from "node:test";
import { length, sub, type Vec3 } from "@haffi/engine/math";
import { CAST } from "@haffi/engine/rider/cast";
import { DEFAULT_GEAR } from "@haffi/engine/rider/gear";
import type { Rider } from "@haffi/engine/rider/rider";
import { Pose, skeletonFor } from "@haffi/engine/rider/skeleton";
import { STEP } from "@haffi/engine/sim/board";
import { emeraldWave } from "../src/surf/location.ts";
import { ANGLES, beats, RideRecorder, RidePlayback, validRide } from "../src/surf/replay.ts";
import { HANDS_OFF, Surfer } from "../src/surf/surfer.ts";

const model = (): Pick<Rider, "gear" | "character" | "board" | "light" | "mood" | "pose"> => ({
  character: CAST.woman, gear: DEFAULT_GEAR, pose: new Pose(skeletonFor(CAST.woman.build)),
  board: { position: [0, 0, 0], rotation: [0, 0, 0, 1] }, light: { sky: 1, sun: 1, wet: 1 }, mood: { smile: 0, wind: 0 },
});
const wake = { clear() {}, mark() {}, splash() {} };

test("replay reproduces a free surf wave and world-space poses while scrubbing and changing cameras", () => {
  const wave = emeraldWave();
  wave.setTime(37);
  wave.fit(5.8, 123);
  const rider = model();
  const surfer = new Surfer(wave);
  surfer.restart();
  const recorder = new RideRecorder();
  let saved: Vec3[] = [];
  for (let frame = 0; frame <= 180; frame++) {
    if (frame) for (let step = 1; step <= 4; step++) {
      wave.setTime(37 + (frame - 1 + step / 4) / 60);
      surfer.step(STEP, HANDS_OFF);
    }
    surfer.pose(rider, wake, 1 / 60);
    recorder.sample(wave, rider, surfer);
    if (frame === 60) saved = structuredClone(rider.pose.position);
  }
  recorder.score = 120;
  const best = recorder.finish(wave, 0.43)!;
  assert.ok(validRide(best));
  assert.equal(best.height, 5.8);
  assert.equal(best.material, 0.43);
  assert.ok(Math.abs(best.origin - 123) < 1e-8);
  assert.equal(best.score, 120);
  assert.ok(!beats(119, 9, 9, best));
  assert.ok(beats(120, best.barrel + 1, 0, best));
  assert.equal(recorder.finish(wave, 0.43, best), undefined);
  const playback = new RidePlayback(best, true);
  const actor = model();
  const eyes = new Set<string>();
  for (const angle of ANGLES) {
    playback.control({ seek: 1, paused: true, angle, rate: 1 });
    const { view } = playback.frame(actor, wave, wake, 1 / 60, 0.5);
    eyes.add(view.eye.join(","));
    assert.equal(wave.time, 38);
    assert.ok(view.eye.every(Number.isFinite));
    saved.forEach((point, i) => assert.ok(length(sub(actor.pose.position[i]!, point)) < 0.0001));
  }
  assert.equal(eyes.size, ANGLES.length - 1); // Director chooses one of the physical cameras.
  playback.control({ seek: 0, paused: false, angle: "Director", rate: 0.25, clip: true });
  playback.frame(actor, wave, wake, 0.04, 1);
  assert.equal(playback.time, 0.01);
  assert.equal(playback.end, 2.5);
  playback.frame(actor, wave, wake, 11, 1);
  assert.equal(playback.time, 2.5);
  assert.ok(playback.settings.paused);

  // The ghost follows the next wave, not the previous one's absolute coordinates.
  wave.fit(7.8, -1000);
  assert.ok(playback.ghost(actor, wave, 1));
  assert.ok(Math.abs(actor.board.position[0] - wave.front) < 20);
  assert.ok(!playback.ghost(actor, wave, 4));
});
