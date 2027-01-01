import assert from "node:assert/strict";
import { test } from "node:test";
import { Kayak } from "../src/kayak/physics.ts";
import { pilot } from "../src/kayak/pilot.ts";
import { archive, RaceTape, readRun } from "../src/kayak/replay.ts";

const start = new Kayak().frame();

test("the full race replays from rest to the exact crossing, timed separately from penalties", () => {
  const boat = new Kayak();
  const tape = new RaceTape();
  const checks = [10, 25, 40, 50];
  const samples = [];
  for (let i = 1; i <= 120 * 90 && !boat.frame().finished; i++) {
    // Paddle blindly at first, to miss gates, then follow the line home.
    boat.step(1 / 120, { ...pilot(boat.frame()), ...(i < 120 * 16 && { left: true, right: true }) });
    const frame = boat.frame();
    tape.sample(frame);
    if (checks.includes(i / 120)) samples.push(frame);
  }
  const end = boat.frame();
  const run = tape.finish("woman", end)!;
  assert.ok(end.penalty > 0);
  assert.equal(run.time, end.elapsed + end.penalty);
  assert.equal(run.take.start, 0);
  assert.equal(run.take.duration, end.elapsed);
  assert.deepEqual(readRun(run, -1).position, start.position);
  const last = readRun(run, Infinity);
  assert.ok(last.finished && last.elapsed === end.elapsed);
  assert.ok(Math.abs(last.position[2] - end.position[2]) < 0.0001);
  assert.equal(last.penalty, end.penalty);
  for (const frame of samples.reverse()) {
    const replay = readRun(run, frame.elapsed);
    assert.ok(Math.abs(frame.position[2] - replay.position[2]) < 0.0001);
    assert.ok(Math.abs(Math.hypot(...replay.rotation) - 1) < 0.00001);
    assert.equal(replay.passed, frame.passed);
  }
});

test("a stroke change crosses the neutral pose and a roll ends without an extra half-turn", () => {
  const tape = new RaceTape();
  tape.sample(start);
  tape.sample({ ...start, elapsed: 1, left: 0.96, rolling: true, bank: 2 * Math.PI - 0.1 });
  tape.sample({ ...start, elapsed: 1.04, right: 0.04, bank: 0.02 });
  const run = tape.finish("kai", { ...start, elapsed: 1.05, finished: true, right: 0.06 })!;
  const before = readRun(run, 1.01);
  assert.ok(before.left > 0.97 && before.right === -1);
  const after = readRun(run, 1.03);
  assert.ok(after.left === -1 && after.right > 0 && after.right < 0.03);
  for (let i = 0; i <= 40; i++) {
    const frame = readRun(run, 1 + i / 1000);
    assert.ok(Math.cos(frame.bank) > 0.99);
  }
  assert.ok(!readRun(run, 1.045).finished);
  assert.ok(Math.abs(readRun(run, 1.05).right - 0.06) < 0.0001);
});

test("a long race retains the start, and unfinished or truncated runs don't become bests", async () => {
  const tape = new RaceTape();
  for (let i = 0; i < 30 * 360; i++) tape.sample({ ...start, elapsed: i / 30 });
  assert.equal(tape.finish("ines", { ...start, elapsed: 360 }), undefined);
  assert.equal(tape.finish("ines", { ...start, elapsed: 720, finished: true }), undefined);
  const run = tape.finish("ines", { ...start, elapsed: 360, finished: true })!;
  assert.equal(run.take.start, 0);
  assert.equal(readRun(run, 0).elapsed, 0);
  assert.equal(readRun(run, 360).elapsed, 360);
  await archive("cascade", { ...run, time: 390 });
  await archive("cascade", run);
  const slow = await archive("cascade", { ...run, time: 400 });
  assert.equal(slow.best?.time, 360);
});
