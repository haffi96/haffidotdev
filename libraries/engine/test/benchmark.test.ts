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
