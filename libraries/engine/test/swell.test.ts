import assert from "node:assert/strict";
import { test } from "node:test";
import { dot, sub } from "../src/math.ts";
import { SwellField } from "../src/surface/swell.ts";

test("the nearest incoming crest stays in front and the board follows the local slope", () => {
  const sea = new SwellField(9.5, 12.8);
  for (const x of [-170, 0, 45, 350]) for (let z = -130; z < 130; z += 0.5) {
    const wave = sea.incoming(x, z);
    assert.ok(wave.z <= z && sea.crest(wave.index - 1, x).z > z);
    const { normal } = sea.sample(x, z);
    for (const [dx, dz] of [[0.001, 0], [0, 0.001]] as const) {
      const along = sub(sea.sample(x + dx, z + dz).position, sea.sample(x - dx, z - dz).position);
      assert.ok(Math.abs(dot(normal, along)) < 1e-8);
    }
  }
});
