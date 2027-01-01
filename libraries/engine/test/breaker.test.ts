import assert from "node:assert/strict";
import { test } from "node:test";
import { Breaker, surfacePoint } from "../src/surface/breaker.ts";
import { COLUMNS, ROOT, TIP, TROUGH } from "../src/surface/profile.ts";
import { dot, mad, random } from "../src/math.ts";

const make = () =>
  new Breaker({ height: 6, celerity: 11, throwDistance: 1.05, peel: 9, phaseLength: 9, sun: [-0.8, 0.3] });

test("the table is finite and the sheet normal is the slope of the sheet", () => {
  const wave = make();
  assert.ok(wave.table.every(Number.isFinite));
  wave.setTime(12);
  const a = surfacePoint();
  const b = surfacePoint();
  const next = random(3);
  for (let i = 0; i < 500; i++) {
    const x = wave.front - 30 + next() * 50;
    const u = 15 + next() * (COLUMNS - 32);
    wave.evaluate(x, u, a);
    for (const [dx, du] of [[1e-3, 0], [0, 1e-3]] as const) {
      wave.evaluate(x + dx, u + du, b);
      const step = [0, 1, 2].map((k) => b.position[k]! - a.position[k]!) as [number, number, number];
      const l = Math.hypot(...step);
      if (l > 1e-6) assert.ok(Math.abs(dot(step, a.normal)) / l < 0.02, `x ${x} u ${u}`);
    }
  }
});

test("the lip hangs over open air inside the barrel", () => {
  const wave = make();
  wave.setTime(12);
  const face = surfacePoint();
  const lip = surfacePoint();
  const x = wave.front - 0.95 * 9;
  wave.evaluate(x, (TROUGH + ROOT) / 2, face);
  wave.evaluate(x, TIP - 5, lip);
  assert.ok(lip.position[2] > face.position[2] + 1, "lip is ahead of the face");
  assert.ok(lip.position[1] > face.position[1], "lip is above the face");
  assert.ok(lip.normal[1] < 0, "its underside faces down");
});

test("nearest finds the surface it was moved away from, overhead as well as underfoot", () => {
  const wave = make();
  wave.setTime(20);
  const a = surfacePoint();
  const b = surfacePoint();
  const next = random(5);
  for (let i = 0; i < 400; i++) {
    const u = TROUGH + 4 + next() * (ROOT - TROUGH - 8);
    wave.evaluate(wave.front - 14 + next() * 24, u, a);
    b.u = u + (next() - 0.5) * 3;
    wave.nearest(mad(a.position, a.normal, 0.25), b);
    const gap = Math.hypot(...a.position.map((v, k) => v - b.position[k]!));
    assert.ok(gap < 0.06, `gap ${gap} at column ${u}`);
  }
});

test("water follows the moving sheet through the swell, face and falling lip", () => {
  const wave = make();
  const a = surfacePoint();
  const b = surfacePoint();
  const mid = surfacePoint();
  const dt = 0.0001;
  for (const x of [160, 172, 183, 202]) {
    for (const u of [17, TROUGH, 42, ROOT, TIP, TIP + 7]) {
      wave.setTime(20 - dt);
      wave.evaluate(x, u, a);
      wave.setTime(20 + dt);
      wave.evaluate(x, u, b);
      wave.setTime(20);
      wave.evaluate(x, u, mid);
      const speed = (dot(b.position, mid.normal) - dot(a.position, mid.normal)) / (2 * dt);
      assert.ok(Math.abs(dot(mid.flow, mid.normal) - speed) < 1e-4, `normal speed at x=${x}, u=${u}`);
    }
  }
});
