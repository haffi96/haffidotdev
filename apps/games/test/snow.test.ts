import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { length, qRotate, sub, type Vec3 } from "@haffi/engine/math";
import { emptyCareer } from "@haffi/engine/progress";
import { CAST, RIDER_IDS } from "@haffi/engine/rider/cast";
import { Motions } from "@haffi/engine/rider/motion";
import { jointIndex, Pose, skeletonFor } from "@haffi/engine/rider/skeleton";
import { Tumble } from "@haffi/engine/sim/body";
import { DUCK, STANCE } from "../src/snow/kit.ts";
import { HANDS_OFF, judge, Snowboard, STEP, type SnowFrame, type SnowInput } from "../src/snow/physics.ts";
import { pilot } from "../src/snow/pilot.ts";
import { center, gates, halfWidth, height, kickers, LENGTH, normal, trunkNear } from "../src/snow/piste.ts";
import { Moves } from "../src/snow/rider.ts";
import { STANCES } from "../src/snow/stance.ts";
import { holds, Playback, Tape } from "../src/snow/tape.ts";
import { scoreRun } from "../src/snow/trial.ts";

const ride = (seconds: number, keys: (s: SnowFrame) => SnowInput, each?: (s: SnowFrame) => void, board = new Snowboard()) => {
  for (let t = 0; t < seconds && !board.frame().finished; t += 1 / 60) {
    const held = keys(board.frame());
    board.step(1 / 60, () => held);
    each?.(board.frame());
  }
  return board.frame();
};

test("the run falls all the way, its gates and jumps lie on it, and no tree does", () => {
  for (let z = 0; z < LENGTH; z += 5) {
    assert.ok(height(center(z), z) > height(center(z + 5), z + 5) - 2.7, `it climbs at ${z}`);
    for (let x = -halfWidth(z); x <= halfWidth(z); x += 2) assert.ok(!trunkNear(center(z) + x, z, 1));
  }
  assert.ok(height(0, 0) - height(center(LENGTH), LENGTH) > 200);
  for (const g of gates) {
    assert.ok(Math.abs(g.x - center(g.z)) + g.half < halfWidth(g.z));
    for (const k of kickers) assert.ok(g.z < k.z - k.run || g.z > k.z + 20);
  }
});

test("left alone the board finds the valley, and ridden well it clears every jump without a fall", () => {
  const idle = ride(120, () => HANDS_OFF);
  assert.ok(idle.finished && idle.falls === 0 && idle.time < 90);
  const names: string[] = [];
  const end = ride(120, pilot, (s) => { if (s.trick && s.trick.id > names.length) names.push(s.trick.name); });
  assert.ok(end.finished && end.falls === 0 && end.passed >= 13 && end.points > idle.points * 2);
  assert.equal(names.length, kickers.length);
  assert.ok(names.some((n) => n.includes("360")) && names.some((n) => n.includes("Method")) && names.some((n) => n.includes("Indy")));
});

test("steering goes the way it is held, tucking is fastest and braking stops", () => {
  const after = (input: Partial<SnowInput>, seconds = 4) => ride(seconds, () => ({ ...HANDS_OFF, ...input }));
  assert.ok(after({ steer: 1 }).position[0] > after({}).position[0] + 2);
  assert.ok(after({ steer: -1 }).position[0] < after({}).position[0] - 2);
  assert.ok(after({ pace: 1 }, 8).position[2] > after({}, 8).position[2] + 1);
  const board = new Snowboard();
  ride(5, () => HANDS_OFF, undefined, board);
  const still = ride(5, () => ({ ...HANDS_OFF, pace: -1 }), undefined, board);
  assert.ok(still.speed < 0.2 && still.brake > 0.95, `${still.speed}`);
});

test("nobody gets stuck in the forest, whichever way they hold", () => {
  for (const steer of [1, -1]) {
    let last = 0, since = 0;
    ride(90, () => ({ steer, pace: 0, jump: false }), (s) => {
      since += 1 / 60;
      if (s.position[2] > last + 2) { last = s.position[2]; since = 0; }
      assert.ok(since < 9, `stuck at ${s.position}`);
    });
  }
});

test("tricks are named for the way the rider faces and pay more for more", () => {
  assert.equal(judge(0.1, 1, undefined, 0, 0.4, false), undefined);
  assert.equal(judge(Math.PI * 2, 1, undefined, 0, 1, false)?.name, "Frontside 360");
  assert.equal(judge(Math.PI * 2, -1, "indy", 0.5, 1, true)?.name, "Switch Backside 360 Indy");
  const worth = (spin: number, grab?: "method") => judge(spin, 1, grab, grab ? 0.6 : 0, 1.2, false)!.points;
  assert.ok(worth(Math.PI) < worth(Math.PI * 2) && worth(Math.PI * 2) < worth(Math.PI * 2, "method") && worth(Math.PI * 2, "method") < worth(Math.PI * 4, "method"));
});

test("a tape rides the same run again at any frame rate, from any point", () => {
  const board = new Snowboard(STANCES.man), tape = new Tape();
  const seen: SnowFrame[] = [];
  let t = 0;
  for (let i = 0; !board.frame().finished; i++) {
    // Frames of uneven length, as a busy phone has them.
    const held = pilot(board.frame()), dt = [1 / 60, 1 / 47, 1 / 90][i % 3]!;
    board.step(dt, () => { tape.add(board.ticks, held); return held; });
    t += dt;
    if (i % 700 === 350) seen.push({ ...board.frame(), elapsed: t });
  }
  const run = tape.finish("man", board)!, end = board.frame();
  assert.ok(run.points === end.points && run.ticks === Math.round(end.time / STEP));
  const play = new Playback(JSON.parse(JSON.stringify(run)));
  for (const s of [...seen, ...[...seen].reverse()]) {
    const again = play.at(s.elapsed);
    assert.ok(length(sub(again.position, s.position)) < 0.02, `${again.position} ${s.position}`);
    assert.equal(again.passed, s.passed);
  }
  for (let at = 0; at < play.duration; at += 1 / 31) play.at(at);
  const last = play.at(Infinity);
  assert.ok(last.finished && last.points === run.points && last.time === run.time);
  assert.ok(last.speed < 1, "the rider stops after the line");
  assert.ok(holds(run));
  assert.ok(!holds({ ...run, points: run.points + 10 }) && !holds({ ...run, keys: run.keys.slice(0, 40) }) && !holds({ ...run, keys: [1] }));
});

test("stars need a finished run", () => {
  const career = emptyCareer(), end = ride(120, pilot);
  assert.deepEqual(scoreRun(career, { ...end, finished: false }), []);
  const earned = scoreRun(career, { ...end, passed: gates.length }).map((g) => g.id);
  assert.ok(earned.includes("snow.finish") && earned.includes("snow.gates"));
  assert.deepEqual(scoreRun(career, { ...end, passed: gates.length }), []);
});

const file = readFileSync(new URL("../public/motion/snowboard.bin", import.meta.url));
const motions = new Motions(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);

for (const id of RIDER_IDS) {
  test(`${id} keeps both feet in the bindings and moves without a jerk all the way down`, () => {
    const { build, style } = CAST[id], moves = new Moves(motions), pose = new Pose(skeletonFor(build), style);
    const feet = [jointIndex("footL"), jointIndex("footR")] as const, watched = ["head", "handL", "handR", "hips"].map((n) => jointIndex(n as never));
    let before: Vec3[] | undefined, slip = 0, jerk = 0;
    const end = ride(120, pilot, (s) => {
      moves.update(pose, s);
      assert.ok(pose.position.every((p) => p.every(Number.isFinite)));
      const ankles = moves.ankles(build.height, s.side);
      slip = Math.max(slip, length(sub(pose.position[feet[0]]!, ankles.L.position)), length(sub(pose.position[feet[1]]!, ankles.R.position)));
      // Measured against the board, so that only the body's own movement counts.
      const now = watched.map((j) => sub(pose.position[j]!, s.position));
      if (before) jerk = Math.max(jerk, ...now.map((p, i) => length(sub(p, before![i]!))));
      before = now;
      // Nobody rides with their head under the snow.
      assert.ok(pose.position[watched[0]!]![1] > s.position[1] - s.above + 0.45);
    }, new Snowboard(STANCES[id]));
    assert.ok(end.finished);
    assert.ok(slip < 0.02, `feet slip ${slip}`);
    assert.ok(jerk < 0.4, `${jerk} m in one frame`);
  });
}

test("both feet point out, and the front one is whichever the rider leads with", () => {
  const moves = new Moves(motions);
  for (const side of [1, -1] as const) {
    const { L, R } = moves.ankles(1.7, side);
    assert.ok(Math.abs(L.position[2] - side * STANCE) < 1e-9 && Math.abs(R.position[2] + side * STANCE) < 1e-9);
    for (const foot of [L, R]) {
      const toes = qRotate(foot.rotation, [0, 0, 1]);
      assert.ok(toes[0] * side < -0.9 && Math.sign(toes[2]) === Math.sign(foot.position[2]), `${toes}`);
      assert.ok(Math.abs(Math.abs(toes[2]) - Math.sin((DUCK * Math.PI) / 180)) < 1e-6);
    }
  }
});

test("a fall slides down the hill, stays on top of the snow and keeps both boots on the board", () => {
  const { build, style } = CAST.man, pose = new Pose(skeletonFor(build), style), board = new Snowboard(STANCES.man);
  const s = ride(7, () => HANDS_OFF, undefined, board);
  new Moves(motions).update(pose, s);
  const fall = new Tumble({ height, normal }, pose, () => s.velocity, 2 * STANCE), feet = [jointIndex("footL"), jointIndex("footR")] as const;
  for (let t = 0; t < 2; t += 1 / 120) fall.step(1 / 120);
  fall.write(pose);
  for (const name of ["head", "hips", "handL", "handR"] as const) {
    const p = pose.position[jointIndex(name)]!;
    assert.ok(p[1] > height(p[0], p[2]) - 0.05 && p[1] < height(p[0], p[2]) + 1.9, `${name} ${p[1] - height(p[0], p[2])}`);
  }
  assert.ok(pose.position[jointIndex("hips")]![2] > s.position[2] + 3);
  const apart = length(sub(pose.position[feet[0]]!, pose.position[feet[1]]!));
  assert.ok(Math.abs(apart - 2 * STANCE) < 0.08, `${apart} m apart`);
});
