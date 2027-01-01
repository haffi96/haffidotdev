import assert from "node:assert/strict";
import { test } from "node:test";
import { LENGTH, shoreline } from "../src/surf/coast.ts";
import { BREAKS } from "../src/surf/location.ts";

for (const name of BREAKS) {
  test(`the shore at ${name} repeats without a seam and stands clear of the wave`, () => {
    const { ground, placements } = shoreline(name);
    const points = ground.bytes.byteLength / 20;
    const at = new Float32Array(ground.bytes.buffer, 0, points * 5);
    const rows = points / (LENGTH / 6 + 1);
    for (let j = 0; j < rows; j++) {
      const first = j * 5, last = (points - rows + j) * 5;
      assert.equal(at[last]! - at[first]!, LENGTH);
      for (const axis of [1, 2]) assert.ok(Math.abs(at[first + axis]! - at[last + axis]!) < 1e-3, `row ${j}`);
    }
    for (let i = 0; i < points; i++) {
      assert.ok(Number.isFinite(at[i * 5 + 1]!) && Number.isFinite(at[i * 5 + 2]!));
      // Whitewater and a rider swept inshore never reach land.
      if (at[i * 5 + 1]! > 1) assert.ok(at[i * 5 + 2]! > 60, `land ${at[i * 5 + 2]} m from the wave`);
    }
    assert.ok(ground.triangles.every((t) => t >= 0 && t < points));
    assert.ok(placements.length > 500);
    for (const p of placements) assert.ok(p.position[2] - p.scale > 20, `${p.model} ${p.position[2]} m from the wave`);
  });
}
