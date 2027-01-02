import assert from "node:assert/strict";
import { test } from "node:test";
import { add, dot, length, normalize, sub, type Vec3 } from "../src/math.ts";
import { CAST, RIDER_IDS } from "../src/rider/cast.ts";
import { eyesOf, FirstPerson } from "../src/rider/eyes.ts";
import { jointIndex, Pose, skeletonFor } from "../src/rider/skeleton.ts";

const HEAD = jointIndex("head"), ahead = (v: { eye: Vec3; target: Vec3 }) => normalize(sub(v.target, v.eye));
const standing = () => new Pose(skeletonFor(CAST.woman.build));

test("every rider sees from between their own eyes", () => {
  for (const id of RIDER_IDS) {
    const { build } = CAST[id], [x, y, z] = eyesOf(new Pose(skeletonFor(build)));
    assert.ok(Math.abs(x) < 1e-6 && Math.abs(y / build.height - 1.632) < 0.01 && z / build.height > 0.06 && z / build.height < 0.1, id);
  }
});

test("the eyes keep up with travel, and take the shake out of the head", () => {
  const pose = standing(), person = new FirstPerson(), rest = [...pose.position[HEAD]!] as Vec3;
  let least = 9, most = -9;
  for (let i = 0; i < 240; i++) {
    const body: Vec3 = [0, 0, (i / 60) * 20];
    pose.position[HEAD] = add(add(rest, body), [0, 0.03 * Math.sin((i / 60) * 2 * Math.PI * 8), 0]);
    const { eye } = person.view({ pose, body, gaze: [0, 0, 1], time: i / 60, aspect: 1.8 });
    assert.ok(Math.abs(eye[2] - body[2] - 0.077) < 0.02, "no lag at speed");
    if (i > 30) { least = Math.min(least, eye[1]); most = Math.max(most, eye[1]); }
  }
  assert.ok(most - least < 0.024, `bobbed ${most - least}`);
});

test("the gaze never whips round, comes to rest, and cuts only across a gap", () => {
  const pose = standing(), person = new FirstPerson();
  const see = (gaze: Vec3, time: number) => person.view({ pose, body: [0, 0, 0], gaze, time, aspect: 1.8 });
  let last = ahead(see([0, 0, 1], 0));
  for (let i = 1; i <= 180; i++) {
    const now = ahead(see([0, 0, -1], i / 60));
    assert.ok(Math.acos(Math.min(1, dot(now, last))) <= 2.6 / 60 + 1e-4);
    last = now;
  }
  assert.ok(dot(last, [0, 0, -1]) > 0.999);
  assert.deepEqual(see([1, 0, 0], 3), see([1, 0, 0], 3), "a paused picture holds still");
  assert.ok(dot(ahead(see([1, 0, 0], 9)), [1, 0, 0]) > 0.9999);
});

test("leaning tips the horizon the same way a little, and never with reduced motion", () => {
  const pose = standing(), sight = { pose, body: [0, 0, 0] as Vec3, gaze: [0, 0, 1] as Vec3, up: normalize([1, 1, 0]), time: 0, aspect: 1.8 };
  const { up } = new FirstPerson().view(sight);
  assert.ok(up![0] > 0.1 && up![0] < 0.25);
  assert.ok(length(sub(new FirstPerson(true).view(sight).up!, [0, 1, 0])) < 1e-9);
});
