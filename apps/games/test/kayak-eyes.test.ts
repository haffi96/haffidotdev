import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, cross, dot, length, normalize, qAxis, qMul, qRotate, sub, type Vec3 } from "@haffi/engine/math";
import type { View } from "@haffi/engine/renderer";
import { CAST, type RiderId } from "@haffi/engine/rider/cast";
import { jointIndex, Pose, skeletonFor } from "@haffi/engine/rider/skeleton";
import { center, drops, halfWidth, height, level, rocks } from "../src/kayak/course.ts";
import { Eyes } from "../src/kayak/eyes.ts";
import { bank, dressing } from "../src/kayak/gorge.ts";
import { paddle } from "../src/kayak/paddle.ts";
import { Kayak, type KayakFrame } from "../src/kayak/physics.ts";
import { pilot } from "../src/kayak/pilot.ts";
import { bodyOf } from "./body.ts";

type Seen = { s: KayakFrame; view: View; gaze: Vec3; pose: Pose; eyes: Eyes };
const WIDE = 16 / 9;

/** Paddles from the start and looks at every frame. `ram` steers at the boulder there, `hang` is the time spent upside down. */
function ride(see: (now: Seen) => void, { id = "woman" as RiderId, until = 480, ram = 0, hang = 1, reduced = false } = {}) {
  const boat = new Kayak(), eyes = new Eyes(reduced), pose = new Pose(skeletonFor(CAST[id].build), CAST[id].style);
  const rock = rocks.find((r) => r.z === ram);
  let down = 0;
  for (let i = 0; i < 60 * 90; i++) {
    const s = boat.frame(), [x, , z] = s.position;
    if (s.finished || z > until) return;
    const keys = { ...pilot(s), roll: false };
    if (rock && !s.capsizes && z > rock.z - 22 && z < rock.z) {
      const nose = qRotate(s.rotation, [0, 0, 1]), off = Math.atan2(rock.x - x, rock.z - z) - Math.atan2(nose[0], nose[2]);
      keys.left = off < 0.06; keys.right = off > -0.06;
    }
    down = s.capsized ? down + 1 / 60 : 0;
    boat.step(1 / 60, { ...keys, roll: down > hang });
    const now = boat.frame();
    paddle(pose, now, true);
    const view = eyes.view(now, pose, WIDE);
    see({ s: now, view, gaze: normalize(sub(view.target, view.eye)), pose, eyes });
  }
}

/** Where a point lands in the picture: 0 in the middle, 1 at the edges. */
function project({ eye, target, up = [0, 1, 0], fov }: View, p: Vec3): [x: number, y: number] {
  const forward = normalize(sub(target, eye)), right = normalize(cross(forward, up)), away = sub(p, eye);
  const scale = Math.max(0.01, dot(away, forward)) * Math.tan(fov / 2);
  return [dot(away, right) / scale / WIDE, dot(away, cross(right, forward)) / scale];
}

test("a whole run is steady: no jumps in place, no whipping round, a level horizon and the bow in the picture", () => {
  for (const id of ["woman", "man"] as const) {
    const cut = bodyOf(id, 8);
    let last: Seen | undefined, frames = 0, bow = 0, blocked = 0, clipped = 0;
    ride((now) => {
      const { s, view, gaze, pose } = now;
      if (last) {
        assert.ok(length(sub(sub(view.eye, last.view.eye), sub(s.position, last.s.position))) < 0.05, `the head jumped at ${s.position[2]}`);
        assert.ok(Math.acos(Math.min(1, dot(gaze, last.gaze))) < 2.3 / 60, `the view whipped round at ${s.position[2]}`);
      }
      assert.ok(Math.abs(view.up![0]) + Math.abs(view.up![2]) < 0.2);
      assert.ok(view.eye[1] > height(view.eye[0], view.eye[2], s.elapsed), "only a capsize goes under");
      const [x, y] = project(view, add(s.position, qRotate(s.rotation, [0, 0.2, 1.33])));
      if (Math.abs(x) < 0.7 && y < 0 && y > -1) bow++;
      for (const side of ["L", "R"]) {
        const [hx, hy] = project(view, pose.position[jointIndex("hand" + side)]!);
        if (Math.abs(hx) < 0.25 && hy > -0.3) blocked++;
      }
      if (frames++ % 3 === 0 && cut(pose, view, WIDE)) clipped += 3;
      last = { ...now, s, view };
    }, { id });
    assert.ok(frames > 3000 && bow / frames > 0.93, `bow in view for ${bow / frames}`);
    assert.ok(blocked / frames < 0.02, `a hand in the way for ${blocked / frames}`);
    // A hard landing may throw a hand past the lens, in the spray.
    assert.ok(clipped <= 9, `the lens cuts into the rider for ${clipped} frames`);
  }
});

test("the eyes drop over the lip of a ledge before the boat does", () => {
  const steepest = drops.map(() => 0), flat: number[] = [];
  ride(({ s: { position: [, , z] }, gaze }) => {
    if (z > 60 && z < 75) flat.push(gaze[1]);
    drops.forEach((d, i) => { if (z > d.z - 4 && z < d.z + 1) steepest[i] = Math.min(steepest[i]!, gaze[1]); });
  });
  const usual = flat.reduce((a, b) => a + b) / flat.length;
  assert.ok(usual < -0.12 && usual > -0.35);
  steepest.forEach((y) => assert.ok(y < usual - 0.05 && y > -0.85, `${y} against ${usual}`));
});

test("a capsize goes under water and comes back up without turning the picture over", () => {
  for (const ram of [154, 197]) {
    let last: Seen | undefined, hung = 0, up = 0, dry = 1;
    ride((now) => {
      const { s, view, gaze, eyes } = now, deep = height(view.eye[0], view.eye[2], s.elapsed) - view.eye[1];
      if (last) {
        assert.ok(length(sub(view.eye, last.view.eye)) < 0.35);
        assert.ok(Math.acos(Math.min(1, dot(gaze, last.gaze))) < 2.3 / 60);
      }
      assert.ok(normalize(view.up!)[1] > Math.cos(0.45), "the sky stays up");
      assert.equal(eyes.immersion > 0, deep > 0);
      if (deep > 0) assert.equal(eyes.lens, 0);
      // Hanging still, the eyes find the bright surface overhead.
      if (s.capsized && Math.abs(s.bank) > 3.14) { hung++; assert.ok(deep > 0.3); if (hung > 50) assert.ok(gaze[1] > 0.3); }
      if (s.capsizes && !s.capsized && !s.rolling) { up++; if (up === 1) assert.ok(eyes.lens > 0.2); dry = eyes.lens; }
      last = { ...now, s, view };
    }, { ram, hang: 2, until: ram + 45 });
    assert.ok(hung > 50 && up > 150 && dry < 0.1, `${hung} ${up} ${dry}`);
  }
});

test("the eyes never end up inside a boulder or the bank, even upside down beside one", () => {
  const data = readFileSync(new URL("../public/scenery/nature.bin", import.meta.url)), start = 4 + data.readUInt32LE(0);
  const head = JSON.parse(data.subarray(4, start).toString()) as { name: string; vertices: number; at: number }[];
  const stones = dressing().filter((p) => p.model.startsWith("boulder") && rocks.some((r) => Math.hypot(p.position[0] - r.x, p.position[2] - r.z) < r.radius)).map((p) => {
    const { vertices, at } = head.find((h) => h.name === p.model)!;
    return { p, points: Array.from({ length: vertices }, (_, i) => qRotate(p.rotation, [0, 2, 4].map((k) => data.readInt16LE(start + at + i * 20 + k) / 32767 * p.scale) as Vec3)) };
  });
  const frame = new Kayak().frame(), pose = new Pose(skeletonFor(CAST.man.build));
  // Everywhere the hull can touch a boulder or the shore, at every stage of a capsize.
  const check = (x: number, z: number, bow: number, heel: number) => {
    // Behind a boulder that all but touches the shore there is no room to fall over in.
    if (rocks.some((r) => Math.abs(r.z - z) < 3 && Math.abs(x - center(z)) > Math.abs(r.x - center(r.z)) && halfWidth(r.z) - Math.abs(r.x - center(r.z)) < r.radius + 2.2 && Math.sign(x - center(z)) === Math.sign(r.x - center(r.z)))) return;
    const position: Vec3 = [x, height(x, z), z], rotation = qMul(qAxis([0, 1, 0], bow), qAxis([0, 0, 1], heel));
    const s = { ...frame, position, rotation, bank: heel, capsized: true };
    paddle(pose, s, true);
    const { eye } = new Eyes().view(s, pose, WIDE), off = eye[0] - center(eye[2]), side = Math.sign(off) || 1;
    assert.ok(eye[1] > level(eye[2]) + bank(eye[2], side, Math.abs(off) - halfWidth(eye[2])) + 0.1, `in the bank at ${z}`);
    for (const { p, points } of stones) {
      const from = sub(eye, p.position), far = length(from);
      if (far > p.scale * 1.5) continue;
      const way = normalize(from), skin = Math.max(0, ...points.filter((v) => dot(normalize(v), way) > 0.97).map(length));
      assert.ok(far > skin + 0.05, `in the boulder at ${z}, rolled ${heel}: ${far} of ${skin}`);
    }
  };
  for (const roll of [0.1, 0.8, 1.6, 2.4, Math.PI, -2.4, -1.6, -0.8]) {
    for (const r of rocks) for (let a = 0; a < 6.28; a += 0.52) check(r.x + Math.cos(a) * (r.radius + 0.34), r.z + Math.sin(a) * (r.radius + 0.34), Math.cos(a) > 0 ? a : a - Math.PI, roll);
    for (let z = 10; z < 480; z += 7) for (const side of [1, -1]) check(center(z) + side * (halfWidth(z) - 0.34), z, 0, roll);
  }
});

test("reduced motion keeps the horizon level and the lens dry", () => {
  let under = 0;
  ride(({ view, eyes }) => {
    assert.ok(length(sub(normalize(view.up!), [0, 1, 0])) < 1e-9);
    assert.equal(eyes.lens, 0);
    assert.ok(eyes.immersion < 0.1);
    if (eyes.immersion > 0) under++;
  }, { ram: 197, until: 240, reduced: true });
  assert.ok(under > 40);
});

test("changing the view cuts straight to the seat, and a paused picture holds still", () => {
  const boat = new Kayak(), eyes = new Eyes(), pose = new Pose(skeletonFor(CAST.woman.build));
  const look = () => { paddle(pose, boat.frame(), true); return eyes.view(boat.frame(), pose, WIDE); };
  look();
  boat.step(0.2, { left: true, right: false, back: false, roll: false });
  eyes.cut();
  const cut = look();
  assert.deepEqual(look(), cut);
  const fresh = new Eyes().view(boat.frame(), pose, WIDE);
  assert.ok(length(sub(fresh.eye, cut.eye)) < 1e-9 && length(sub(fresh.target, cut.target)) < 1e-9);
});

test("the paddle drawn from the seat is held in both hands, still reaches the water and stays out of the eyes", () => {
  const frame = new Kayak().frame();
  for (const { build, style } of Object.values(CAST)) {
    const pose = new Pose(skeletonFor(build), style), eye: Vec3 = add(frame.position, [0, 0.73 * build.height / 1.65, 0]);
    for (const side of [1, -1]) for (const back of [false, true]) {
      let lowest = 9;
      for (let i = 0; i <= 60; i++) {
        const { position, rotation } = paddle(pose, { ...frame, left: side > 0 ? i / 60 : -1, right: side < 0 ? i / 60 : -1, back }, true)[1]!;
        const along = (x: number) => add(position, qRotate(rotation, [x, 0, 0]));
        for (const [label, m] of [["L", 1], ["R", -1]] as const)
          assert.ok(length(sub(along(m * 0.322 * build.height), pose.position[jointIndex("hand" + label)]!)) < 0.095 * build.height, "shaft left the palm");
        for (let x = -1; x <= 1; x += 0.1) assert.ok(length(sub(along(x), eye)) > 0.2);
        lowest = Math.min(lowest, along(side * 1.02)[1] - frame.position[1]);
      }
      assert.ok(lowest < -0.12);
    }
  }
});
