import assert from "node:assert/strict";
import { test } from "node:test";
import { add, cross, dot, normalize, qRotate, sub, type Vec3 } from "../src/math.ts";
import { boardMesh } from "../src/rider/board.ts";
import { CAST } from "../src/rider/cast.ts";
import { previewKit } from "../src/rider/preview.ts";
import type { Rider } from "../src/rider/rider.ts";
import { jointIndex, Pose, skeletonFor } from "../src/rider/skeleton.ts";

test("the gear camera keeps each rider and the whole board in frame through a full turn", () => {
  const { positions } = boardMesh(0);
  for (const { build, style } of Object.values(CAST)) {
    const pose = new Pose(skeletonFor(build), style);
    const rider: Pick<Rider, "pose" | "board" | "light"> = {
      pose, board: { position: [0, 0, 0], rotation: [0, 0, 0, 1] }, light: { sky: 1, sun: 1, wet: 0 },
    };
    for (const aspect of [0.48, 360 / 377, 1.2, 2]) {
      for (let i = 0; i < 12; i++) {
        const { eye, target, fov } = previewKit(rider, i * Math.PI / 6, i, aspect);
        const forward = normalize(sub(target, eye));
        const right = normalize(cross(forward, [0, 1, 0]));
        const up = cross(right, forward);
        const check = (point: Vec3) => {
          const d = sub(point, eye);
          const h = dot(d, forward) * Math.tan(fov / 2);
          assert.ok(Math.abs(dot(d, right)) < h * aspect && Math.abs(dot(d, up)) < h);
        };
        pose.position.forEach(check);
        check(add(pose.position[jointIndex("head")]!, [0, 0.26 * build.height, 0]));
        const { rotation, position } = rider.board;
        if (i === 0) assert.ok(qRotate(rotation, [0, 1, 0])[2] > 0.95, "deck faces the camera");
        for (let j = 0; j < positions.length; j += 3) {
          check(add(position, qRotate(rotation, [positions[j]!, positions[j + 1]!, positions[j + 2]!])));
        }
      }
    }
  }
});
