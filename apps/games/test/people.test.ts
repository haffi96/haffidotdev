import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { RIDER_IDS } from "@haffi/engine/rider/cast";
import { decodeGlb, PART } from "@haffi/engine/rider/mesh";
import { JOINTS } from "@haffi/engine/rider/skeleton";

const folder = new URL("../public/people/", import.meta.url);

for (const id of RIDER_IDS) {
  test(`${id} fits the shared skeleton and the budget for phones`, () => {
    const packed = readFileSync(new URL(`${id}.glb.gz`, folder));
    const file = gunzipSync(packed);
    const mesh = decodeGlb(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
    const points = mesh.positions.length / 3;
    assert.ok(mesh.indices.length / 3 < 45_000 && packed.byteLength < 2e6);
    assert.ok(mesh.indices.every((i) => i < points));
    assert.ok(mesh.joints.every((j) => j < JOINTS.length));
    for (let i = 0; i < points; i++) {
      assert.equal(mesh.weights[i * 4]! + mesh.weights[i * 4 + 1]! + mesh.weights[i * 4 + 2]! + mesh.weights[i * 4 + 3]!, 255);
    }
    // Hands, feet and face all survived the cutting away of skin under clothes.
    const has = (joint: string) => mesh.joints.some((j, i) => i % 4 === 0 && JOINTS[j] === joint && mesh.paint[i] !== PART.shorts);
    for (const joint of ["index2L", "index2R", "thumb2L", "little2R", "toesL", "toesR", "head"]) assert.ok(has(joint), `${id} lost ${joint}`);
    assert.ok(mesh.blink.some((v) => Math.abs(v) > 0.004) && mesh.smile.some((v) => Math.abs(v) > 0.004));
    for (const picture of [`${id}.webp`, `${id}-relief.webp`]) assert.ok(existsSync(new URL(picture, folder)));
  });
}

for (const id of RIDER_IDS) {
  test(`${id} has clothes for the snow within the same budget`, () => {
    const packed = readFileSync(new URL(`${id}-snow.glb.gz`, folder)), file = gunzipSync(packed);
    const mesh = decodeGlb(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
    assert.ok(mesh.indices.length / 3 < 45_000 && packed.byteLength < 2e6);
    const parts = new Set(mesh.paint.filter((_, i) => i % 4 === 0));
    for (const part of ["jacket", "trousers", "glove", "head", "eye"] as const) assert.ok(parts.has(PART[part]), `${id} lost the ${part}`);
    assert.ok(!parts.has(PART.shorts) && !parts.has(PART.suit) && !parts.has(PART.vest));
    for (const picture of [`${id}-snow.webp`, `${id}-snow-relief.webp`]) assert.ok(existsSync(new URL(picture, folder)));
  });
}
