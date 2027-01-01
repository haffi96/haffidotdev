import assert from "node:assert/strict";
import { test } from "node:test";
import { dot, lerp, normalize, smoothstep, sub, type Vec3 } from "@haffi/engine/math";
import { STEP } from "@haffi/engine/sim/board";
import { Ocean } from "../src/surf/ocean.ts";
import { catchView, FACE, FOLLOW } from "../src/surf/takeoff.ts";
import { CAMERAS, FollowCamera } from "../src/surf/camera.ts";
import { BREAKS, waveFor } from "../src/surf/location.ts";
import { HANDS_OFF, Surfer } from "../src/surf/surfer.ts";

for (const name of BREAKS) {
  test(`${name} chase view stays smooth cutting back through the lip`, () => {
    const wave = waveFor(name);
    wave.setTime(20);
    const surfer = new Surfer(wave);
    surfer.restart();
    const views = [390 / 844, 844 / 390].flatMap((aspect) =>
      [false, true].map((reduced) => ({
        camera: new FollowCamera(wave, reduced), aspect, reduced, last: undefined as Vec3 | undefined,
      })));
    let bank = 0;
    for (let frame = 0; frame < 420; frame++) {
      const steer = frame < 198 ? -1 : frame < 348 ? 1 : 0;
      for (let i = 0; i < 4; i++) {
        wave.setTime(wave.time + STEP);
        surfer.step(STEP, { ...HANDS_OFF, steer });
      }
      assert.equal(surfer.lost, undefined);
      if (frame === 197) assert.equal(surfer.enclosure, 0, "open sound and framing on the flats");
      for (const view of views) {
        const { target, eye, up } = view.camera.view(surfer, view.aspect, STEP * 4);
        const forward = normalize(sub(target, eye));
        if (view.last) assert.ok(dot(forward, view.last) > Math.cos(Math.PI / 60), `camera jumped at frame ${frame}`);
        view.last = forward;
        const roll = Math.abs(up![2]);
        if (view.reduced) assert.equal(roll, 0);
        bank = Math.max(bank, roll);
      }
    }
    assert.ok(bank > 0.02 && bank <= 0.11);
  });
}

for (const name of BREAKS) {
  test(`${name} camera follows the catch continuously from paddle to ride`, () => {
    const wave = waveFor(name);
    const { height, phaseLength, celerity } = wave.options;
    const ocean = new Ocean(height, celerity);
    wave.setTime(20);
    for (let i = 0; i < 5 / STEP && !ocean.riding; i++) {
      wave.setTime(wave.time + STEP);
      ocean.step(STEP, { steer: 0, pace: i * STEP < 1.2 ? 1 : 0, press: i * STEP >= 1.2 });
    }
    assert.ok(ocean.riding);
    wave.fit(ocean.riding.height, ocean.x - 0.1 * phaseLength * ocean.riding.height / height);
    const surfer = new Surfer(wave);
    surfer.restart();
    const views = [390 / 844, 844 / 390].flatMap((aspect) => CAMERAS.map((mode) => {
      const camera = new FollowCamera(wave);
      camera.cut(mode);
      return { camera, aspect, last: ocean.view(ocean.deck().position, aspect) };
    }));
    for (let frame = 0; frame <= FOLLOW * 60 + 1; frame++) {
      const t = frame / 60;
      if (frame) for (let i = 0; i < 4; i++) {
        wave.setTime(wave.time + STEP);
        ocean.step(STEP, HANDS_OFF);
        surfer.step(STEP, HANDS_OFF);
      }
      const position: Vec3 = [...surfer.board.position];
      position[1] = lerp(ocean.deck(t).position[1], position[1], smoothstep(0, FACE, t));
      for (const v of views) {
        const ride = v.camera.view(surfer, v.aspect, 1 / 60);
        const view = t < FOLLOW ? catchView(ocean, position, ride, v.aspect, t, false) : ride;
        const from = normalize(sub(v.last.target, v.last.eye));
        const to = normalize(sub(view.target, view.eye));
        assert.ok(dot(from, to) > Math.cos(frame ? Math.PI / 60 : 1e-6), `${v.camera.name} turned abruptly at ${t}s`);
        assert.ok(Math.abs(view.fov - v.last.fov) < 0.02);
        v.last = view;
      }
    }
  });
}
