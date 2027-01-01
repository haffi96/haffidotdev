import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { halves } from "../src/gpu/half.ts";
import { Equipment } from "../src/world/equipment.ts";

test("numbers packed for the GPU survive at half precision", () => {
  const read = (h: number) => {
    const e = (h >> 10) & 31, m = h & 1023, s = h >> 15 ? -1 : 1;
    return s * (e ? 2 ** (e - 15) * (1 + m / 1024) : 2 ** -14 * (m / 1024));
  };
  const values = [0, 1, -1, 0.5, -2.75, 9.3, 0.001, 1000];
  const packed = halves(new Float32Array(values));
  values.forEach((v, i) => assert.ok(Math.abs(read(packed[i]!) - v) <= Math.abs(v) * 0.001 + 1e-6, `${v}`));
});

test("a painted edge falls between two close rings instead of blurring across the shape", () => {
  const m = new Equipment();
  m.loft(0, 4, 8, (t, a) => [Math.cos(a), Math.sin(a), t], (t) => t < 0.33 ? [1, 0, 0] : [0, 0, 1]);
  const at = (colour: number) => m.vertices.flatMap((_, i) => i % 11 === 0 && m.vertices[i + 6 + colour] === 1 ? [m.vertices[i + 2]!] : []);
  const gap = Math.min(...at(2)) - Math.max(...at(0));
  assert.ok(gap > 0 && gap < 0.003, `${gap}`);
  assert.ok(m.indices.every((i) => i < m.vertices.length / 11));
});

test("the exported kit holds every model the games place, each inside the file", () => {
  const data = readFileSync(new URL("../../../apps/games/public/scenery/nature.bin", import.meta.url));
  const length = data.readUInt32LE(0);
  const head = JSON.parse(data.subarray(4, 4 + length).toString()) as { name: string; vertices: number; indices: number; at: number }[];
  for (const name of ["boulder0", "crag0", "cobble0", "log", "fern", "shrub", "spruce", "firFar", "pineCard", "palm"]) assert.ok(head.some((h) => h.name === name), name);
  for (const h of head) assert.ok(4 + length + h.at + h.vertices * 20 + h.indices * 2 <= data.length, h.name);
});
