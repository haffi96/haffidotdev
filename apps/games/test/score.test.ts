import assert from "node:assert/strict";
import { test } from "node:test";
import type { Move } from "../src/surf/moves.ts";
import { points, SurfScore } from "../src/surf/score.ts";
import { HANDS_OFF } from "../src/surf/surfer.ts";

const air: Extract<Move, { type: "air" }> = {
  type: "air", name: "Straight air", halves: 0, flips: 0, grab: false,
  kickflip: false, seconds: 2, height: 3, quality: 1,
};
const snap: Move = { type: "turn", name: "Snap", degrees: 100, load: 2 };
const barrel: Move = { type: "barrel", name: "Barrel", seconds: 2 };
const fall: Move = { type: "fall", name: "Wipeout", cause: "landing" };
const carving = { ...HANDS_OFF, steer: 1 };

test("airs reward rotations, board releases, style and clean landings", () => {
  const kick = { ...air, release: "Kickflip", kickflip: true } as const;
  assert.equal(points(kick), points(air) + 240);
  assert.ok(points({ ...air, release: "360 Shove-it" }) > points(kick));
  const tre = { ...air, release: "Tre flip", halves: -2, flips: 1 } as const;
  assert.ok(points(tre) > points(kick));
  assert.ok(points(tre) > points({ ...tre, quality: 0.3 }));
  assert.ok(points({ ...tre, style: "Tail tweak", grab: true }) > points({ ...tre, grab: true }));
  assert.ok(points({ ...barrel, seconds: 10 }) > points(barrel));
  assert.equal(points(fall), 0);
});

test("a wipeout before landing loses only the exposed points", () => {
  const score = new SurfScore();
  const ride = (moves: Move[], dt: number, sent = false) => score.step(moves, { sent }, dt, carving);
  ride([barrel], 0);
  assert.equal(ride([], 4)?.total, points(barrel));
  ride([snap], 0);
  const chain = ride([barrel], 3.9)!;
  assert.equal(chain.pending, 2 * (points(snap) + points(barrel)));
  ride([], 3.9);
  assert.equal(ride([], 2, true), undefined);
  const failed = ride([air, fall], 0.2)!;
  assert.equal(failed.change, -chain.pending);
  assert.equal(failed.pending, 0);
  assert.equal(failed.total, points(barrel));
});

test("the fifth different move banks immediately", () => {
  const score = new SurfScore();
  const moves: Move[] = [air, snap, barrel, { ...snap, name: "Cutback" }, { ...snap, name: "Lip rebound" }];
  for (const move of moves.slice(0, 4)) score.step([move], { sent: false }, 1, carving);
  const bank = score.step(moves.slice(4), { sent: false }, 1, carving)!;
  assert.equal(bank.total, 5 * moves.reduce((n, m) => n + points(m), 0));
  assert.equal(bank.change, bank.total);
  assert.equal(bank.full, true);
  assert.equal(bank.pending, 0);
});

test("automatic turns cannot farm points and a deliberate turn counts after release", () => {
  const score = new SurfScore();
  assert.equal(score.step([snap], { sent: false }, 5, HANDS_OFF), undefined);
  score.step([], { sent: false }, 0.1, carving);
  assert.equal(score.step([snap], { sent: false }, 0.5, HANDS_OFF)?.pending, points(snap));
  assert.equal(score.step([snap], { sent: false }, 4, HANDS_OFF)?.total, points(snap));
});

test("a named transition boosts a chain once, then resets on a bank", () => {
  const score = new SurfScore();
  const step = (moves: Move[], dt = 0) => score.step(moves, { sent: false }, dt, carving);
  const first = step([barrel, air])!;
  assert.equal(first.link, "Barrel launch");
  assert.equal(first.pending, 2 * (points(barrel) + points(air) + 100));
  const bottom = { ...snap, name: "Bottom turn" } as const;
  assert.equal(step([bottom])?.pending, 3 * (points(barrel) + points(air) + 100 + points(bottom)));
  assert.equal(step([], 4)?.link, undefined);
  assert.equal(step([air, bottom])?.link, "Touchdown");
});
