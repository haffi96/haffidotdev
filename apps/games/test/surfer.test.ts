import assert from "node:assert/strict";
import { test } from "node:test";
import { dot, length, mad, sub } from "@haffi/engine/math";
import { CAST } from "@haffi/engine/rider/cast";
import { standOnBoard } from "@haffi/engine/rider/ride";
import { jointIndex, Pose, skeletonFor } from "@haffi/engine/rider/skeleton";
import { Body } from "@haffi/engine/sim/body";
import { STEP } from "@haffi/engine/sim/board";
import { surfacePoint } from "@haffi/engine/surface/breaker";
import { Coach, type Cue } from "../src/surf/coach.ts";
import { emeraldWave } from "../src/surf/location.ts";
import { Moves, type Move } from "../src/surf/moves.ts";
import { HANDS_OFF, Surfer, type Controls } from "../src/surf/surfer.ts";

/** Surfs with a frame rate of `hz`. Stops early when the rider comes off. */
const ride = (seconds: number, controls: (t: number, s: Surfer) => Partial<Controls>, { hz = 60, from = 20 } = {}) => {
  const wave = emeraldWave();
  wave.setTime(from);
  const surfer = new Surfer(wave);
  surfer.restart();
  const watch = new Moves();
  const moves: Move[] = [];
  const seen = { u: [99, 0], phase: [99, -99], top: 0, hops: 0 };
  const parts = Math.ceil(1 / hz / STEP - 1e-6);
  let flying = false;
  for (let i = 0; i < seconds * hz; i++) {
    const input = { ...HANDS_OFF, ...controls(i / hz, surfer) };
    for (let k = 1; k <= parts; k++) {
      wave.setTime(from + (i + k / parts) / hz);
      surfer.step(1 / hz / parts, input);
      moves.push(...watch.watch(surfer, 1 / hz / parts));
      if (surfer.board.airborne && !flying) seen.hops++;
      flying = surfer.board.airborne;
    }
    const { contact, position } = surfer.board;
    seen.u = [Math.min(seen.u[0]!, contact.u), Math.max(seen.u[1]!, contact.u)];
    seen.phase = [Math.min(seen.phase[0]!, contact.phase), Math.max(seen.phase[1]!, contact.phase)];
    seen.top = Math.max(seen.top, position[1]);
    if (surfer.lost !== undefined) return { ...seen, moves, ended: i / hz, surfer };
  }
  return { ...seen, moves, ended: undefined, surfer };
};
const airs = (moves: Move[]) => moves.filter((m) => m.type === "air");
/** Runs ahead, drops, turns off the bottom and lets a loaded crouch go at the lip; `trick` holds the controls in the air. */
const launch = (trick: (sinceTakeoff: number, s: Surfer) => Partial<Controls>) => (t: number, s: Surfer): Partial<Controls> => {
  if (t < 3) return { pace: t < 1.5 ? 1 : 0 };
  if (s.board.airborne && t > 4.5) return trick(s.board.air, s);
  if (t < 3.9) return { steer: -1 };
  return t < 6 ? { steer: 1, press: s.board.contact.u < 52 } : {};
};
const SETS = [20, 27, 33, 40, 47];

for (const [hz, from] of [[120, 20], [60, 33], [50, 47]] as const)
  test(`holds a line with no hands for a minute at ${hz} frames a second`, () => {
    const r = ride(60, () => ({}), { hz, from });
    assert.equal(r.ended, undefined);
    assert.equal(r.hops, 0);
    assert.ok(r.u[0]! > 35 && r.u[1]! < 47, `columns ${r.u}`);
  });

test("slows into the barrel and comes out again", () => {
  const r = ride(24, (t) => ({ pace: t < 8 ? -1 : t > 14 ? 1 : 0 }));
  assert.equal(r.ended, undefined);
  assert.ok(r.phase[1]! > 1.3, `deepest ${r.phase[1]}`);
  assert.ok(r.surfer.barrel > 4);
  assert.ok(r.moves.some((m) => m.type === "barrel"));
});

test("carves up and down the face, leaning into every turn", () => {
  for (const from of SETS) {
    const r = ride(30, (t) => ({ steer: Math.sin(t * 2.4) }), { from });
    assert.equal(r.ended, undefined, `fell from ${from}`);
    assert.ok(r.u[1]! - r.u[0]! > 15, `columns ${r.u}`);
    assert.ok(r.moves.filter((m) => m.type === "turn").length > 5);
  }
});

test("flies off the lip and rides away", () => {
  for (const from of SETS) {
    const r = ride(12, launch(() => ({})), { from });
    assert.equal(r.ended, undefined, `fell from ${from}`);
    const [air] = airs(r.moves);
    assert.ok(air && air.seconds > 1 && air.halves === 0 && air.quality > 0.7, JSON.stringify(air));
    assert.ok(r.top > 6.4, `highest ${r.top}`);
  }
});

test("spins a full turn when asked and lets go to land it", () => {
  let landed = 0;
  for (const from of SETS) {
    const r = ride(12, launch((air) => ({ steer: air > 0.05 && air < 1.2 ? 1 : 0, press: air > 0.3 && air < 1.2 })), { from });
    const [air] = airs(r.moves);
    if (r.ended === undefined && air && air.halves >= 2 && air.grab) landed++;
  }
  assert.ok(landed >= 4, `landed ${landed} of ${SETS.length}`);
});

test("a plain jump is safe whenever it is asked for", () => {
  let named = 0;
  for (let i = 0; i < 24; i++) {
    const wait = 1.5 + ((i * 0.97) % 6);
    const hold = 0.9 + ((i * 0.41) % 1.5);
    const r = ride(wait + hold + 4, (t) => (t > wait && t < wait + hold ? { steer: 1, press: true } : {}), { from: 20 + i * 1.7 });
    assert.equal(r.ended, undefined, `fell after waiting ${wait.toFixed(2)} s and holding ${hold.toFixed(2)} s`);
    if (airs(r.moves).length) named++;
  }
  assert.ok(named >= 22, `only ${named} of 24 jumps were seen`);
});

test("asking for a spin just before take-off still jumps, and spins", () => {
  const seen = { jumped: 0, spun: 0, fell: 0 };
  for (let i = 0; i < 24; i++) {
    const wait = 1.5 + ((i * 0.97) % 6);
    const go = wait + 1.5;
    const r = ride(go + 5, (t) => (t < wait ? {} : t < go ? { steer: 1, press: true } : t > go + 0.1 && t < go + 0.9 ? { steer: -1 } : {}), { from: 20 + i * 1.7 });
    const [air] = airs(r.moves);
    if (air) seen.jumped++;
    if (air?.halves) seen.spun++;
    if (r.ended !== undefined) seen.fell++;
  }
  assert.ok(seen.jumped + seen.fell >= 22 && seen.fell <= 3, JSON.stringify(seen));
});

test("a jump asked for from deep in the barrel still happens", () => {
  const seen = { jumped: 0, fell: 0, slowest: 0 };
  for (let i = 0; i < 20; i++) {
    // Sinks into the barrel first, for longer each time.
    const deep = 1 + i * 0.25;
    const go = deep + 1.5;
    let left = 0;
    const r = ride(go + 9, (t, s) => {
      if (s.sent && !left) left = t - go;
      return t < deep ? { pace: -1 } : t < go ? { steer: 1, press: true } : t > go + 0.1 && t < go + 0.95 ? { steer: -1 } : {};
    }, { from: 20 + i * 1.7 });
    if (airs(r.moves).length) seen.jumped++;
    if (r.ended !== undefined) seen.fell++;
    seen.slowest = Math.max(seen.slowest, left);
  }
  assert.ok(seen.jumped === 20 && seen.fell === 0, JSON.stringify(seen));
});

test("letting go of the climb late does not start a trick", () => {
  for (const wait of [5, 8, 12]) {
    const r = ride(wait + 6, (t, s) => (t > wait && (!s.board.airborne || s.board.air < 0.25) && t < wait + 1.7 ? { steer: 1, press: true } : {}));
    const [air] = airs(r.moves);
    assert.equal(r.ended, undefined);
    assert.ok(air && !air.flips && !air.halves && !air.grab, JSON.stringify(air));
  }
});

test("jumps never pass through the lip", () => {
  const wave = emeraldWave();
  const [a, b] = [surfacePoint(), surfacePoint()];
  const side = (p: number[], q: number[], r: number[]) => Math.sign((q[0]! - p[0]!) * (r[1]! - p[1]!) - (q[1]! - p[1]!) * (r[0]! - p[0]!));
  for (const wait of [2, 3, 5, 8, 12, 25]) {
    wave.setTime(20);
    const s = new Surfer(wave);
    let before: number[] | undefined;
    for (let t = 0; t < wait + 3.5; t += STEP) {
      wave.setTime(wave.time + STEP);
      s.step(STEP, t > wait && t < wait + 1.6 ? { steer: 1, pace: 0, press: true } : HANDS_OFF);
      if (!s.board.airborne || t < wait) {
        before = undefined;
        continue;
      }
      // The rider's shins against a slice of the wave.
      const [x, y, z] = mad(s.board.position, s.board.deck, 0.3);
      const now = [z, y];
      if (before && s.board.air < 1)
        for (let u = 57; u < 83; u++) {
          const p = wave.evaluate(x, u, a).position;
          const q = wave.evaluate(x, u + 1, b).position;
          const [c, d] = [[p[2], p[1]], [q[2], q[1]]];
          assert.ok(side(before, now, c) === side(before, now, d) || side(c, d, before) === side(c, d, now), `through the lip after waiting ${wait} s`);
        }
      before = now;
    }
  }
});

test("a trick held into the water is a wipeout", () => {
  for (const from of SETS) {
    const r = ride(12, launch(() => ({ pace: -1 })), { from });
    assert.ok(r.ended !== undefined, "rode away from a half flip");
    assert.ok(r.moves.some((m) => m.type === "fall"));
  }
});

test("a fallen body tumbles without coming apart or folding backwards", () => {
  const wave = emeraldWave();
  wave.setTime(20);
  const s = new Surfer(wave);
  const pose = new Pose(skeletonFor(CAST.man.build));
  const { position, rotation } = s.board;
  standOnBoard(pose, { board: position, boardRotation: rotation, up: [0, 1, 0], side: 1, crouch: 0.4, lean: 0, look: [99, 1, 0], trail: undefined, time: 0 });
  const body = new Body(wave, pose, 41, () => [9, -8, 3]);
  const span = () => Math.max(...body.position.flatMap((a) => body.position.map((b) => length(sub(a, b)))));
  for (let i = 0; i < 720; i++) {
    wave.setTime(20 + i * STEP);
    body.step(STEP);
    assert.ok(body.position.every((p) => p.every(Number.isFinite)));
    assert.ok(span() < 2.6, `stretched to ${span()} m at step ${i}`);
  }
  body.write(pose);
  assert.ok(pose.rotation.every((q) => Math.abs(Math.hypot(...q) - 1) < 1e-3));
});

test("someone who only does what the lessons say learns everything without falling", () => {
  const wave = emeraldWave();
  wave.setTime(20);
  const s = new Surfer(wave);
  const [coach, moves] = [new Coach(), new Moves()];
  let cue: Cue = { lesson: "climb", at: "try" };
  const obey = (): Partial<Controls> => {
    if (cue.lesson === "over" || cue.at === "done") return {};
    if (cue.at === "flying") return cue.lesson === "spin" && s.board.air > 0.3 && s.board.air < 1 ? { steer: -1 } : {};
    return { climb: { steer: 1 }, drop: { steer: -1 }, barrel: { pace: -1 }, jump: { steer: 1, press: true }, spin: { steer: 1, press: true } }[cue.lesson];
  };
  let t = 0;
  for (; t < 90 && cue.lesson !== "over"; t += STEP) {
    wave.setTime(20 + t);
    const controls = { ...HANDS_OFF, ...obey() };
    s.step(STEP, controls);
    cue = coach.watch(s, controls, moves.watch(s, STEP), STEP) ?? cue;
    assert.equal(s.lost, undefined, `fell during ${JSON.stringify(cue)} after ${t.toFixed(1)} s`);
  }
  assert.equal(cue.lesson, "over");
  assert.ok(t < 45, `took ${t.toFixed(0)} s`);
});

for (const [model, hz] of [["woman", 60], ["man", 30]] as const)
  test(`trails only the back fingertips while carving within reach at ${hz} fps`, () => {
    const wave = emeraldWave();
    wave.setTime(20);
    const surfer = new Surfer(wave);
    const pose = new Pose(skeletonFor(CAST[model].build));
    const rider = { pose, board: surfer.board, light: { sky: 1, sun: 1, wet: 0 }, mood: { smile: 0, wind: 0 } };
    const surface = surfacePoint();
    let touches = 0;
    for (let i = 0; i < hz; i++) {
      const t = i / hz;
      const input = { ...HANDS_OFF, steer: t < 0.55 ? 1 : -1 };
      const parts = Math.round(1 / (hz * STEP));
      for (let k = 0; k < parts; k++) {
        wave.setTime(wave.time + STEP);
        surfer.step(STEP, input);
      }
      surfer.pose(rider, {
        splash() {},
        mark(_tail, u, _force, _dt, hand) {
          if (t < 0.15 || t > 0.7) assert.equal(hand, undefined);
          if (!hand) return;
          touches++;
          const wrist = pose.position[jointIndex("handL")]!;
          surface.u = u;
          wave.nearest(wrist, surface);
          assert.ok(dot(sub(wrist, surface.position), surface.normal) > 0.05, "wrist stays above water");
          assert.ok(length(sub(hand.position, pose.position[jointIndex("middle2L")]!)) < 0.07, "foam starts at the fingers");
        },
      }, 1 / hz);
    }
    assert.ok(touches >= hz * 0.2, "sustains contact through the turn");
  });

test("a fast climb loads the legs and rebounds once on the upper face", () => {
  let peak = 0;
  const r = ride(2.15, (_, s) => {
    peak = Math.max(peak, s.pump);
    if (s.pump > 0.5) assert.ok(s.board.afloat && s.board.contact.u > 45);
    return { steer: 1 };
  });
  assert.ok(peak > 0.95);
  assert.equal(r.moves.filter((m) => m.name === "Lip rebound").length, 1);
  assert.equal(r.surfer.pump, 0);
  assert.equal(r.ended, undefined);
});

test("fresh aerial taps flick the board, held grabs steer the reach and rotations combine", () => {
  for (const hz of [30, 120]) {
    const jump = (control: (air: number) => Partial<Controls>) => {
      const r = ride(5, (t, s) => s.sent ? control(s.board.air) : t < 1.6 ? { steer: 1, press: true } : {}, { hz });
      assert.equal(r.ended, undefined);
      const [air] = airs(r.moves);
      assert.ok(air);
      return air;
    };
    const flick = jump((a) => ({ press: a >= 0.1 && a < 0.2, steer: a > 0.4 && a < 1.18 ? 1 : 0 }));
    assert.ok(flick.kickflip && !flick.grab && flick.halves >= 2);
    for (const sign of [1, -1]) {
      const air = jump((a) => ({ steer: a > 0.08 && a < 1 ? sign : 0, press: a > 0.15 && a < 1 }));
      assert.ok(air.grab && !air.kickflip);
      assert.equal(air.style, sign > 0 ? "Nose reach" : "Tail tweak");
    }
    const held = jump((a) => ({ press: a < 0.85 }));
    assert.ok(held.grab && !held.kickflip && !held.style);
  }
});

test("a fast climb stays ahead of the curl until launch", () => {
  const r = ride(6, (t, s) => s.sent ? { press: s.board.air > 0.1 && s.board.air < 0.2 }
    : t < 1.6 ? { steer: 1, press: true } : {}, { from: 28.8 });
  assert.equal(r.ended, undefined);
  assert.ok(airs(r.moves)[0]?.kickflip);
});
