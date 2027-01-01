import assert from "node:assert/strict";
import { test } from "node:test";
import { bedHeight, center, current, gates, halfWidth, LENGTH, rapid } from "../src/kayak/course.ts";
import { banks, mountains, surface } from "../src/kayak/gorge.ts";

function validate(mesh: ReturnType<typeof surface>, stride: number) {
  assert.equal(mesh.points.length % stride, 0);
  assert.equal(mesh.triangles.length % 3, 0);
  assert.ok(mesh.points.every(Number.isFinite));
  const count = mesh.points.length / stride;
  assert.ok(mesh.triangles.every(i => i >= 0 && i < count));
  assert.ok(mesh.offsets.every((i, n) => i % 3 === 0 && (n === 0 || i > mesh.offsets[n - 1]!)));
}

test("water vertices carry the same riverbed, rapid strength and eddies as the hull simulation", () => {
  const mesh = surface();
  validate(mesh, 11);
  let backflow = false;
  for (let i = 0; i < mesh.points.length; i += 11 * 29) {
    const x = mesh.points[i]!, z = mesh.points[i + 2]!;
    assert.equal(mesh.points[i + 1], bedHeight(x, z));
    assert.equal(mesh.points[i + 3], rapid(z));
    const flow = current(x, z);
    assert.equal(mesh.points[i + 6], flow[0]);
    assert.equal(mesh.points[i + 7], flow[2]);
    if (flow[2] < 0) backflow = true;
  }
  assert.ok(backflow);
});

test("both slalom posts and the finish line are drawn at their scoring positions", () => {
  validate(mountains(), 7);
  const mesh = banks();
  validate(mesh, 7);
  const posts = [...gates, { x: center(LENGTH), z: LENGTH, halfWidth: halfWidth(LENGTH) - 0.15 }];
  const found = posts.map(() => new Set<number>());
  for (let i = 0; i < mesh.points.length; i += 7) {
    const gate = mesh.points[i + 3]! - 4;
    if (gate < 0) continue;
    const { x, z, halfWidth } = posts[gate]!;
    const dx = mesh.points[i]! - x;
    if (Math.abs(mesh.points[i + 2]! - z) < 0.1 && Math.abs(Math.abs(dx) - halfWidth) < 0.1) found[gate]!.add(Math.sign(dx));
  }
  for (const sides of found) assert.equal(sides.size, 2);
});
