import assert from "node:assert/strict";
import { test } from "node:test";
import { Benchmark } from "../src/gpu/benchmark.ts";

test("a phone report separates early and sustained performance, excluding pauses", () => {
  const benchmark = new Benchmark();
  for (const minute of [0,1]) {
    benchmark.pause();
    for (let i = 0; i <= 120; i++) {
      benchmark.sample(minute * 600000 + 500 * i, { fps: minute ? 50 : 60, cpu: 1, gpu: 0, scale: 1, slowest: 20 });
    }
  }
  const report = benchmark.report();
  assert.equal(report.seconds, 120);
  assert.equal(report.openingMinute?.fps, 60);
  assert.equal(report.latestMinute?.fps, 50);
  assert.equal(report.latestMinute?.gpuMs, undefined);
});

test("time to first goal and the ten-minute sample count only active play", () => {
  const b = new Benchmark();
  const sample = { fps: 60, cpu: 2, gpu: 4, scale: 0.8, slowest: 17 };
  for (let i = 0; i <= 10; i++) b.sample(i * 1000, sample);
  b.pause();
  b.sample(900000, sample);
  b.goal(900600);
  b.goal(900800);
  assert.equal(b.report().firstGoalSeconds, 10.6);
  for (let i = 1; i < 590; i++) b.sample(900000 + i * 1000, sample);
  assert.equal(b.report().sustained, false);
  b.sample(1490000, sample);
  assert.equal(b.report().sustained, true);
});
