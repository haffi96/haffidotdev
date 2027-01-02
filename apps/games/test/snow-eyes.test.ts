import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, cross, dot, length, normalize, qRotate, scale, sub, type Vec3 } from "@haffi/engine/math";
import type { View } from "@haffi/engine/renderer";
import { CAST, RIDER_IDS, type RiderId } from "@haffi/engine/rider/cast";
import { Motions } from "@haffi/engine/rider/motion";
import { jointIndex, Pose, skeletonFor } from "@haffi/engine/rider/skeleton";
import { Tumble } from "@haffi/engine/sim/body";
import { Chase } from "../src/snow/camera.ts";
import { Eyes } from "../src/snow/eyes.ts";
import { HALF, STANCE } from "../src/snow/kit.ts";
import { HANDS_OFF, Snowboard, type SnowFrame, type SnowInput } from "../src/snow/physics.ts";
import { pilot } from "../src/snow/pilot.ts";
import { height, normal } from "../src/snow/piste.ts";
import { Moves } from "../src/snow/rider.ts";
import { STANCES } from "../src/snow/stance.ts";
import { bodyOf } from "./body.ts";

const file = readFileSync(new URL("../public/motion/snowboard.bin", import.meta.url));
const motions = new Motions(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
const WIDE = 16 / 9, TALL = 390 / 844, HEAD = jointIndex("head");
const ahead = (v: View) => normalize(sub(v.target, v.eye)), angle = (a: Vec3, b: Vec3) => Math.acos(Math.min(1, dot(a, b)));
/** Where a point is in the picture, from -1 to 1 both ways, or nothing if it is behind. */
const place = (v: View, aspect: number, p: Vec3) => {
  const g = ahead(v), right = normalize(cross(g, v.up ?? [0, 1, 0])), d = sub(p, v.eye), far = dot(d, g) * Math.tan(v.fov / 2);
  return far > 0.05 ? [dot(d, right) / far / aspect, dot(d, cross(right, g)) / far] as const : undefined;
};

type Seen = { s: SnowFrame; view: View; pose: Pose; moves: Moves; eyes: Eyes };
/** A whole run through a rider's eyes, as the game draws it. */
const watch = (id: RiderId, keys: (s: SnowFrame) => SnowInput, each: (now: Seen) => void, { aspect = WIDE, reduced = false, seconds = 120 } = {}) => {
  const { build, style } = CAST[id], board = new Snowboard(STANCES[id]), eyes = new Eyes(reduced), chase = new Chase();
  const moves = new Moves(motions), pose = new Pose(skeletonFor(build), style);
  let fall: Tumble | undefined;
  for (let t = 0; t < seconds && board.frame().elapsed < board.frame().time + 1.5; t += 1 / 60) {
    const held = keys(board.frame());
    board.step(1 / 60, () => held);
    const s = board.frame();
    moves.inside = eyes.inside(s);
    if (s.fallen >= 0) {
      fall ??= new Tumble({ height, normal }, pose, (p) => add(scale(s.velocity, 1.35 + Math.max(0, p[1] - s.position[1]) * 0.24 * Math.min(1, s.speed / 6)), [0, 0.8, 0]), 2 * STANCE);
      fall.pull = add(s.position, [0, 0.25, 0]);
      fall.step(1 / 120); fall.step(1 / 120);
      fall.write(pose);
      moves.reset();
    } else { fall = undefined; moves.update(pose, s); }
    each({ s, view: eyes.view(s, pose, aspect, chase.view(s, aspect, reduced)), pose, moves, eyes });
  }
  return board.frame();
};

for (const id of RIDER_IDS) {
  test(`${id} sees the nose of the board and the front glove, and never a jolt, through jumps, spins and landings`, () => {
    const cut = bodyOf(id, 6);
    let frame = 0, riding = 0, nose = 0, glove = 0, before: { gaze: Vec3; eye: Vec3 } | undefined;
    const end = watch(id, pilot, ({ s, view, pose, moves }) => {
      assert.ok(view.eye.every(Number.isFinite) && view.eye[1] > height(view.eye[0], view.eye[2]) + 0.4, `under the snow at ${s.elapsed}`);
      if (s.finished) return;
      const gaze = ahead(view), eye = sub(view.eye, s.position);
      if (before) {
        assert.ok(angle(gaze, before.gaze) < 2 / 60, `whips round at ${s.elapsed}`);
        assert.ok(length(sub(eye, before.eye)) < 0.14, `jumps at ${s.elapsed}`);
      }
      before = { gaze, eye };
      if (frame++ % 3 === 0) assert.equal(cut(pose, view, WIDE), 0, `the lens cuts into the rider at ${s.elapsed}`);
      const way = normalize([s.velocity[0], 0, s.velocity[2]]);
      if (s.speed > 2) assert.ok(dot(normalize([gaze[0], 0, gaze[2]]), way) > 0.75, `looks away from the run at ${s.elapsed}`);
      if (s.airborne || s.elapsed < 0.5) return;
      riding++;
      const inside = (p: Vec3) => { const at = place(view, WIDE, p); return !!at && Math.abs(at[0]) < 1 && Math.abs(at[1]) < 1; };
      if (inside(add(moves.board.position, qRotate(moves.board.rotation, [0, 0.09, HALF * 0.97])))) nose++;
      if (inside(pose.position[jointIndex(s.side > 0 ? "handL" : "handR")]!)) glove++;
    });
    assert.ok(end.finished && end.falls === 0);
    assert.ok(nose / riding > 0.95, `nose ${nose / riding}`);
    assert.ok(glove / riding > 0.9, `glove ${glove / riding}`);
  });
}

test("on a phone held upright the board is still there when riding straight", () => {
  let riding = 0, nose = 0;
  watch("woman", pilot, ({ s, view, moves }) => {
    if (s.airborne || Math.abs(s.edge) > 0.25 || s.elapsed < 0.5 || s.finished) return;
    const at = place(view, TALL, add(moves.board.position, qRotate(moves.board.rotation, [0, 0.09, HALF * 0.97])));
    riding++;
    if (at && Math.abs(at[0]) < 1 && at[1] > -1) nose++;
  }, { aspect: TALL });
  assert.ok(nose / riding > 0.95, `${nose / riding}`);
});

test("a spin turns the board under steady eyes and hands", () => {
  let most = 0, turned = 0;
  watch("woman", pilot, ({ s, view, pose }) => {
    if (!s.airborne || Math.abs(s.whirl) < 2) return;
    turned = Math.max(turned, Math.abs(s.spin));
    const way = Math.atan2(s.velocity[0], s.velocity[2]), chest = sub(pose.position[jointIndex("upperArmL")]!, pose.position[jointIndex("upperArmR")]!);
    // Left stays left: nobody ever looks down their own collar.
    assert.ok(chest[0] * Math.cos(way) - chest[2] * Math.sin(way) > -0.12, `faces back at ${s.elapsed}`);
    const g = ahead(view);
    most = Math.max(most, Math.abs(Math.atan2(Math.sin(Math.atan2(g[0], g[2]) - way), Math.cos(Math.atan2(g[0], g[2]) - way))));
  });
  assert.ok(turned > 5 && most < 0.7, `${most}`);
});

/** Turns into the trees and holds on. */
const reckless = (s: SnowFrame): SnowInput => (s.elapsed < 7 ? HANDS_OFF : { steer: 1, pace: 0, jump: false });

test("in a fall the view backs out smoothly, shows the head only once it is clear of it, and cuts back in", () => {
  let fell = false, before: { gaze: Vec3; eye: Vec3; down: boolean } | undefined, nearest = 9;
  const end = watch("man", reckless, ({ s, view, pose, eyes }) => {
    const down = s.fallen >= 0, gaze = ahead(view);
    assert.ok(view.eye[1] > height(view.eye[0], view.eye[2]) + 0.4, `under the snow at ${s.elapsed}`);
    fell ||= down;
    if (before && !(before.down && !down)) {
      assert.ok(angle(gaze, before.gaze) < 4 / 60, `whips round at ${s.fallen}`);
      assert.ok(length(sub(sub(view.eye, s.position), before.eye)) < 0.2, `jumps at ${s.fallen}`);
    }
    if (down && !eyes.inside(s)) nearest = Math.min(nearest, length(sub(view.eye, pose.position[HEAD]!)));
    if (!down) assert.ok(eyes.inside(s) && length(sub(view.eye, pose.position[HEAD]!)) < 0.6);
    before = { gaze, eye: sub(view.eye, s.position), down };
  }, { seconds: 25 });
  assert.ok(fell && end.falls > 0);
  assert.ok(nearest > 0.4, `${nearest} m from the head`);
});

test("past the line the view leaves the eyes, and ends where the chase camera is", () => {
  const chase = new Chase();
  let last: Seen | undefined, outside: View | undefined, nearest = 9;
  watch("kai", pilot, (now) => {
    last = now; outside = chase.view(now.s, WIDE, false);
    if (!now.eyes.inside(now.s)) nearest = Math.min(nearest, length(sub(now.view.eye, now.pose.position[HEAD]!)));
  });
  assert.ok(nearest > 0.35, `${nearest} m from the head`);
  assert.ok(last!.s.finished && !last!.eyes.inside(last!.s) && length(sub(last!.view.eye, outside!.eye)) < 0.4);
});

test("with reduced motion the horizon stays level, the lens does not breathe, and a fall is a plain cut", () => {
  const lenses = new Set<number>();
  watch("man", reckless, ({ s, view, eyes }) => {
    if (s.fallen >= 0) return assert.ok(!eyes.inside(s));
    lenses.add(view.fov);
    assert.ok(Math.abs(normalize(cross(ahead(view), view.up!))[1]) < 1e-6);
  }, { reduced: true, seconds: 20 });
  assert.equal(lenses.size, 1);
});

test("going back in a replay or changing seat is a cut to a clean view", () => {
  const { build, style } = CAST.ines, board = new Snowboard(STANCES.ines), moves = new Moves(motions), pose = new Pose(skeletonFor(build), style), eyes = new Eyes();
  moves.inside = true;
  for (let i = 0; i < 600; i++) { const held = pilot(board.frame()); board.step(1 / 60, () => held); moves.update(pose, board.frame()); eyes.view(board.frame(), pose, WIDE); }
  eyes.cut();
  const view = eyes.view(board.frame(), pose, WIDE), fresh = new Eyes().view(board.frame(), pose, WIDE);
  assert.deepEqual(view, fresh);
});
