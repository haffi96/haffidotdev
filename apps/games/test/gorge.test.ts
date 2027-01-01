import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { qRotate } from "@haffi/engine/math";
import { bedHeight, center, current, gates, halfWidth, LENGTH, level, rapid, rocks } from "../src/kayak/course.ts";
import { bank, dressing, END, MAP, slalom, START, survey, terrain } from "../src/kayak/gorge.ts";

test("the drawn water carries the same height, rapids and eddies as the hull simulation", () => {
  const { shape, state } = survey();
  let backflow = false;
  for (let j = 0; j < MAP.along; j += 7) for (let i = 0; i < MAP.across; i += 5) {
    const z = START + (END - START) * j / (MAP.along - 1);
    const x = center(z) + (2 * i / (MAP.across - 1) - 1) * (halfWidth(z) + MAP.margin);
    const k = (j * MAP.across + i) * 4, flow = current(x, z);
    assert.ok(Math.abs(shape[k]! + level(z) - bedHeight(x, z)) < 1e-4);
    assert.ok(Math.abs(shape[k + 2]! - flow[0]) < 1e-4 && Math.abs(shape[k + 3]! - flow[2]) < 1e-4);
    assert.ok(Math.abs(state[k + 3]! - rapid(z)) < 1e-4);
    if (flow[2] < 0) backflow = true;
  }
  assert.ok(backflow);
});

test("both slalom posts and the finish line hang at their scoring positions", () => {
  const { points, triangles } = slalom();
  assert.ok(points.every(Number.isFinite));
  assert.ok(triangles.every((i) => i < points.length / 11));
  const posts = [...gates, { x: center(LENGTH), z: LENGTH, halfWidth: halfWidth(LENGTH) - 0.4 }];
  const found = posts.map(() => new Set<number>());
  for (let i = 0; i < points.length; i += 11) {
    const { x, z, halfWidth } = posts[points[i + 3]!]!, dx = points[i]! - x;
    if (Math.abs(points[i + 2]! - z) < 0.1 && Math.abs(Math.abs(dx) - halfWidth) < 0.1) found[points[i + 3]!]!.add(Math.sign(dx));
  }
  for (const sides of found) assert.equal(sides.size, 2);
});

test("every boulder that can be hit is drawn where the hull meets it, and the banks stay out of the channel", () => {
  const stones = dressing().filter((p) => p.model.startsWith("boulder"));
  for (const r of rocks) {
    assert.ok(stones.some((p) => Math.hypot(p.position[0] - r.x, p.position[2] - r.z) < 1e-6 && Math.abs(p.scale - r.radius * 1.2) < 1e-6));
  }
  for (let z = 0; z < LENGTH; z += 3) for (const side of [-1, 1]) {
    assert.ok(bank(z, side, -1) < 0 && bank(z, side, 3) > 0);
  }
  for (const ground of terrain()) {
    const count = ground.bytes.length / 20;
    assert.ok(ground.triangles.every((i) => i < count));
    assert.equal(ground.chunks.reduce((n, c) => n + c.count, 0), ground.triangles.length);
  }
});

test("no cliff reaches into water that the boat can paddle through", () => {
  const data = readFileSync(new URL("../public/scenery/nature.bin", import.meta.url)), start = 4 + data.readUInt32LE(0);
  const head = JSON.parse(data.subarray(4, start).toString()) as { name: string; vertices: number; at: number }[];
  const points = new Map(head.map((h) => [h.name, Array.from({ length: h.vertices }, (_, i) =>
    [0, 2, 4].map((k) => data.readInt16LE(start + h.at + i * 20 + k) / 32767) as [number, number, number])]));
  for (const p of dressing()) {
    if (!p.model.startsWith("crag")) continue;
    for (const v of points.get(p.model)!) {
      const q = qRotate(p.rotation, v), [x, y, z] = [0, 1, 2].map((k) => p.position[k]! + q[k]! * p.scale) as [number, number, number];
      // From the waterline up to a paddler's helmet.
      if (y < level(z) || y > level(z) + 1.4) continue;
      const into = halfWidth(z) - Math.abs(x - center(z));
      assert.ok(into < 0.5, `${p.model} at ${p.position[2].toFixed(0)} m reaches ${into.toFixed(2)} m into the river`);
    }
  }
});
