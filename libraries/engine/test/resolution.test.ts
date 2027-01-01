import assert from "node:assert/strict";
import { test } from "node:test";
import { Resolution } from "../src/gpu/resolution.ts";

const quality = { minScale: 0.4, maxScale: 0.7 };

test("borderline frame intervals don't constantly rebuild targets on a phone without GPU timing", () => {
  const resolution = new Resolution();
  let scale = 0.6;
  for (let i = 0; i < 60; i++) {
    scale = resolution.update(scale, quality, i % 2 ? 17 : 21, 16.67, false);
    assert.equal(scale, 0.6);
  }
});

test("a slow phone downscales rapidly and recovers only after sustained smooth play", () => {
  const resolution = new Resolution();
  let scale = quality.maxScale;
  const sample = (ms: number) => scale = resolution.update(scale, quality, ms, 16.67, false);
  assert.ok(sample(33) < quality.maxScale);
  for (let i = 0; i < 8; i++) sample(33);
  assert.equal(scale, quality.minScale);
  for (let i = 0; i < 5; i++) assert.equal(sample(16.7), quality.minScale);
  assert.ok(sample(16.7) > quality.minScale);
  for (let i = 0; i < 48; i++) sample(16.7);
  assert.equal(scale, quality.maxScale);
});

test("GPU sampling waits out a single spike and holds steady near the budget", () => {
  const resolution = new Resolution();
  let scale = quality.maxScale;
  const sample = (ms: number) => scale = resolution.update(scale, quality, ms, 7, true);
  assert.equal(sample(9), quality.maxScale);
  for (let i = 0; i < 6; i++) assert.equal(sample(6.8), quality.maxScale);
  sample(9);
  const lowered = sample(9);
  assert.ok(lowered < quality.maxScale);
  assert.equal(sample(4), lowered);
  assert.equal(sample(4), lowered);
  assert.ok(sample(4) > lowered);
});
