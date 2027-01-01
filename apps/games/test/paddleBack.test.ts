import assert from "node:assert/strict";
import { test } from "node:test";
import { dot, length, normalize, qRotate, sub, type Vec3 } from "@haffi/engine/math";
import { CAST } from "@haffi/engine/rider/cast";
import { paddleOnBoard, popUp } from "@haffi/engine/rider/ride";
import { jointIndex, Pose, skeletonFor } from "@haffi/engine/rider/skeleton";
import { STEP } from "@haffi/engine/sim/board";
import { CAMERAS, FollowCamera } from "../src/surf/camera.ts";
import { BREAKS, waveFor } from "../src/surf/location.ts";
import { Ocean } from "../src/surf/ocean.ts";
import { PaddleBack } from "../src/surf/paddleBack.ts";
import { HANDS_OFF, Surfer } from "../src/surf/surfer.ts";
import { catchView } from "../src/surf/takeoff.ts";

for (const name of BREAKS) {
  test(`${name} leaving a barrel carries the rider into the next set`, () => {
    const wave = waveFor(name);
    const ocean = new Ocean(wave.options.height, wave.options.celerity);
    for (let i = 0; i < 6 / STEP && !ocean.riding; i++) ocean.step(STEP, { ...HANDS_OFF, press: true });
    assert.ok(ocean.riding);
    const index = ocean.riding.index;
    wave.setTime(20);
    wave.fit(ocean.riding.height, ocean.x);
    const surfer = new Surfer(wave);
    surfer.restart(0.88);
    const pose = new Pose(skeletonFor(CAST.woman.build));
    const prone = new Pose(pose.skeleton);
    const rider = { pose, board: ocean.deck(), light: { sky: 1, sun: 1, wet: 1 }, mood: { smile: 0, wind: 0 } };
    const wake = { mark() {}, splash() {} };
    const views = [390 / 844, 844 / 390].flatMap(aspect => CAMERAS.map(mode => {
      const camera = new FollowCamera(wave);
      camera.cut(mode);
      return { camera, aspect, last: undefined as Vec3 | undefined };
    }));
    const dt = STEP * 4;
    for (let i = 0; i < 30; i++) {
      for (let j = 0; j < 4; j++) {
        wave.setTime(wave.time + STEP);
        surfer.step(STEP, HANDS_OFF);
      }
      surfer.pose(rider, wake, dt);
      for (const v of views) {
        const view = v.camera.view(surfer, v.aspect, dt);
        v.last = normalize(sub(view.target, view.eye));
      }
    }
    assert.ok(surfer.covered);
    const back = new PaddleBack(ocean, surfer, 3);
    const head = jointIndex("head");
    for (let frame = 0; frame < 120 && !back.done; frame++) {
      const lastHead = sub(pose.position[head]!, rider.board.position);
      const lastNose = qRotate(rider.board.rotation, [0, 0, 1]);
      for (let j = 0; j < 4; j++) {
        wave.setTime(wave.time + STEP);
        back.step(STEP, ocean, surfer);
      }
      const glide = ocean.deck();
      surfer.pose(rider, wake, dt, { height: glide.position[1], rotation: glide.rotation, weight: back.face });
      const { position, rotation } = rider.board;
      paddleOnBoard(prone, position, rotation, ocean.stroke, ocean.effort * (1 - back.brace), back.brace);
      popUp(pose, prone, rotation, back.standing);
      assert.ok(length(sub(sub(pose.position[head]!, position), lastHead)) < 0.12, `head jumped at ${frame}`);
      assert.ok(dot(lastNose, qRotate(rotation, [0, 0, 1])) > Math.cos(0.12), `board snapped at ${frame}`);
      for (const v of views) {
        const ride = v.camera.view(surfer, v.aspect, dt);
        const view = catchView(ocean, position, ride, v.aspect, back.follow, false);
        const direction = normalize(sub(view.target, view.eye));
        assert.ok(dot(direction, v.last!) > Math.cos(Math.PI / 60), `${v.camera.name} jumped at ${frame}`);
        v.last = direction;
      }
    }
    assert.ok(back.done);
    assert.ok(length(sub(pose.position[head]!, prone.position[head]!)) < 1e-6);
    assert.ok(ocean.speed > 2 && Math.cos(ocean.heading) < -0.99);
    assert.ok(ocean.frame.distance > 30);
    assert.equal(ocean.caught, 1);
    for (let i = 0; i < 8 / STEP && !ocean.riding; i++) ocean.step(STEP, { ...HANDS_OFF, press: true });
    assert.equal(ocean.caught, 2);
    assert.equal(ocean.riding?.index, index + 1);
  });
}
