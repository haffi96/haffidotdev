import assert from "node:assert/strict";
import { test } from "node:test";
import { cross, dot, length, mad, normalize, qRotate, sub, type Vec3 } from "@haffi/engine/math";
import type { Renderer, View } from "@haffi/engine/renderer";
import { CAST, type RiderId } from "@haffi/engine/rider/cast";
import { DEFAULT_GEAR } from "@haffi/engine/rider/gear";
import type { Rider } from "@haffi/engine/rider/rider";
import { jointIndex, Pose, skeletonFor } from "@haffi/engine/rider/skeleton";
import { surfacePoint } from "@haffi/engine/surface/breaker";
import { Game } from "../src/play/game.ts";
import type { GameEvent } from "../src/play/messages.ts";
import { Reel } from "../src/play/reel.ts";
import { CAMERAS } from "../src/surf/camera.ts";
import { BREAKS, waveFor, type BreakName } from "../src/surf/location.ts";
import type { BestRide } from "../src/surf/replay.ts";
import { HANDS_OFF, type Controls } from "../src/surf/surfer.ts";
import { bodyOf } from "./body.ts";

const WIDE = 16 / 9, TALL = 390 / 844, FRAME = 1 / 60;
const [HEAD, NECK, FINGER] = ["head", "neck", "middle2R"].map(jointIndex) as [number, number, number];
const ahead = (v: View) => normalize(sub(v.target, v.eye));
const degrees = (a: Vec3, b: Vec3) => Math.acos(Math.min(1, dot(a, b))) * 180 / Math.PI;
/** Whether a point is in the picture. */
const seen = (v: View, aspect: number, p: Vec3) => {
  const g = ahead(v), right = normalize(cross(g, v.up!)), d = sub(p, v.eye), far = dot(d, g) * Math.tan(v.fov! / 2);
  return far > 0.05 && Math.abs(dot(d, right)) < far * aspect && Math.abs(dot(d, cross(right, g))) < far;
};

const person = (id: RiderId) => ({
  character: CAST[id], gear: DEFAULT_GEAR, pose: new Pose(skeletonFor(CAST[id].build), CAST[id].style), ghost: false, firstPerson: false,
  board: { position: [0, 0, 0], rotation: [0, 0, 0, 1] }, light: { sky: 1, sun: 1, wet: 1 }, mood: { smile: 0, wind: 0 }, equip() {},
}) as unknown as Rider;
const wake = { mark() {}, splash() {}, paddle() {}, clear() {} };

/** One drawn frame, with the joints as they were in it. */
type Shot = { view: View; rider: Rider; body: Vec3[]; game: Game; under: number; t: number; /** Points of the body that the lens cuts into, if asked for. */ cut: number };
/** The real game with everything but the drawing. */
const open = (name: BreakName, { id = "woman" as RiderId, aspect = WIDE, reducedMotion = false, clip = false } = {}) => {
  const wave = waveFor(name), rider = person(id), events: GameEvent[] = [], within = clip ? bodyOf(id) : () => 0;
  wave.setTime(20);
  let last!: View, body: Vec3[] = [], cut = 0;
  const renderer = {
    actors: [] as unknown[], lens: 0, immersion: 0, materialOrigin: 0,
    fitWave: (height?: number, front?: number) => wave.fit(height, front),
    render: (_: unknown, view: View) => { last = view; body = rider.pose.position.slice(); cut = within(rider.pose, view, aspect); },
  } as unknown as Renderer & { lens: number; immersion: number };
  const Open = Game as unknown as new (o: object) => Game;
  const game = new Open({ renderer, wave, rider, id, wake, reducedMotion, emit: (e: GameEvent) => events.push(e) });
  let t = 0;
  return {
    game, rider, wave, events, renderer, aspect,
    /** Plays on, with the keys a function of the time since now. */
    run(seconds: number, keys: (t: number) => Partial<Controls> = () => ({}), each?: (shot: Shot) => void, until = () => false) {
      for (let from = t; t - from < seconds && !until(); t += FRAME) {
        game.controls = { ...HANDS_OFF, ...keys(t - from) };
        game.advance(FRAME);
        game.draw({} as GPUTextureView, aspect, FRAME);
        each?.({ view: last, rider, body, game, under: renderer.immersion, t, cut });
      }
    },
  };
};
type Play = ReturnType<typeof open>;
const paddling = ({ events }: Play) => {
  const last = events.findLast((e) => e.type === "ocean");
  return !!last && last.type === "ocean" && !!last.frame.paddling;
};

/** Fails on any frame that would make a player queasy. Once the sea has closed over the eyes, a cut goes unseen. */
const comfort = ({ wave, game, aspect }: Play, lip = true) => {
  const near = surfacePoint();
  let last: Vec3 | undefined, worst = 0, closest = Infinity, tip = 0;
  return {
    get worst() { return worst; }, get closest() { return closest; }, get tip() { return tip; },
    see({ view, rider, under, t }: Shot) {
      const at = `at ${t.toFixed(2)} s, ${aspect.toFixed(2)}`, gaze = ahead(view);
      assert.ok([...view.eye, ...gaze].every(Number.isFinite), at);
      assert.ok(rider.firstPerson, `a head in the picture ${at}`);
      if (last && under < 0.95) worst = Math.max(worst, degrees(gaze, last));
      assert.ok(worst <= 3, `turned ${worst.toFixed(1)} degrees ${at}`);
      last = gaze;
      const right = normalize(cross(gaze, view.up!));
      tip = Math.max(tip, Math.abs(Math.asin(right[1])));
      const sea = game.renderer.ocean;
      if (under > 0.3) return;
      if (sea) closest = Math.min(closest, view.eye[1] - sea.sample(view.eye[0], view.eye[2]).position[1]);
      // Between the two, the water is neither one nor the other, but it always carries the board.
      else if (game.renderer.entry) closest = Math.min(closest, view.eye[1] - rider.board.position[1] - 0.1);
      else if (game.surfer.board.manned) {
        for (const u of lip ? [Math.min(40, game.surfer.board.contact.u), 58] : [Math.min(40, game.surfer.board.contact.u)]) {
          near.u = u;
          wave.nearest(view.eye, near);
          const off = sub(view.eye, near.position);
          if (length(off) < 1.2) closest = Math.min(closest, dot(off, near.normal));
        }
      }
      assert.ok(closest > 0.1, `water over the eyes ${at}: ${closest.toFixed(2)}`);
    },
  };
};

/** Holds Catch once a wave is near enough. */
const catchWave = (play: Play, each?: (shot: Shot) => void) => {
  play.run(8, () => ({ press: true }), each, () => play.events.length > 0 && !paddling(play));
  assert.ok(!paddling(play), "never caught a wave");
};

for (const name of BREAKS) for (const aspect of [WIDE, TALL]) {
  test(`${name}, ${aspect === WIDE ? "wide" : "tall"}: first person is smooth and dry from the paddle out to the paddle after a fall`, () => {
    const play = open(name, { aspect });
    play.game.play(true, true);
    play.game.camera("first");
    const eyes = comfort(play), see = eyes.see;
    play.run(1, (t) => ({ pace: 1, steer: t > 0.5 ? 1 : 0 }), see);
    catchWave(play, see);
    play.run(3, undefined, see);
    play.run(3, (t) => ({ steer: t < 1.5 ? -0.8 : 0.8 }), see);
    play.game.surfer.board.fall("balance");
    play.run(7, undefined, see);
    assert.ok(paddling(play), "never came up again");
    assert.ok(eyes.tip < 0.13, `the horizon tipped by ${eyes.tip}`);
  });
}

// Until when, steering, pace, and Jump.
type Script = [until: number, steer: number, pace: number, press?: boolean][];
const air: Script = [[2, 0, 0], [3.8, 1, 0, true], [4.9, 0, 0]];
const RIDES: Record<string, Script> = {
  "carves and cuts back through the lip": [[3, -1, 0], [5, 1, 0], [7, -1, 0], [9, 1, 0]],
  "sits in the barrel": [[6, 0, -1], [9, 0, 0], [14, 0, 1]],
  "spins an air": [...air, [6, 1, 0]],
  "flips": [...air, [5.8, 0, 1]],
  "flicks the board round": [[2, 0, 0], [3.8, 1, 0, true], [5.3, 0, 0], [5.4, 0, 0, true]],
  "misses a landing": [...air, [7.2, 0, 1]],
};
const follow = (script: Script) => (t: number): Partial<Controls> => {
  const [, steer, pace, press = false] = script.find(([until]) => t < until) ?? [0, 0, 0];
  return { steer, pace, press };
};

for (const name of BREAKS) {
  test(`${name}: every trick is smooth in first person, with board and hand in the picture`, () => {
    for (const [what, script] of Object.entries(RIDES)) for (const reducedMotion of name === "bay" ? [false, true] : [false]) {
      const play = open(name, { reducedMotion });
      play.game.play(true);
      play.game.camera("first");
      // The way back to the curl goes through the falling lip. Everywhere else the eyes stay clear of it.
      const eyes = comfort(play, !what.includes("lip"));
      let frames = 0, nose = 0, hand = 0, fell = false, wet = 0;
      play.run(12, follow(script), (shot) => {
        eyes.see(shot);
        const { view, body, rider: { board }, game } = shot;
        fell ||= !game.surfer.board.manned;
        if (reducedMotion) assert.equal(play.renderer.lens, 0);
        else wet = Math.max(wet, play.renderer.lens);
        if (!game.surfer.board.manned || shot.under > 0.3) return;
        frames++;
        assert.ok(!seen(view, WIDE, body[NECK]!), `${what}: looked down the neck at ${shot.t.toFixed(2)} s`);
        nose += Number(seen(view, WIDE, mad(board.position, qRotate(board.rotation, [0, 0.13, 1]), 0.93)));
        hand += Number(seen(view, WIDE, body[FINGER]!));
      });
      assert.ok(eyes.tip <= (reducedMotion ? 1e-6 : 0.13), `${what}: the horizon tipped by ${eyes.tip}`);
      assert.ok(nose > frames * 0.3 && hand > frames * 0.8, `${what}: nose in ${nose} and hand in ${hand} of ${frames} frames`);
      assert.equal(fell, what === "misses a landing", what);
      if (/air|flip|landing/.test(what) && !reducedMotion) assert.ok(wet > 0.2, `${what}: no spray from the landing`);
    }
  });
}

test("the eyes stay above the piles of whitewater outside a deep barrel", () => {
  const play = open("point");
  play.game.play(true);
  play.game.camera("first");
  const eyes = comfort(play, false);
  let high = 0, blue = 0, frames = 0;
  play.run(12, follow([[4, 0, -1], [6, 1, -1], [8, -1, -1], [10, 1, -1]]), (shot) => {
    eyes.see(shot);
    high = Math.max(high, shot.view.eye[1] - shot.body[HEAD]![1]);
    frames++;
    blue += Number(shot.under > 0.2);
  });
  assert.ok(high > 0.9, `${high}`);
  assert.ok(blue > 0 && blue < frames * 0.15, `water over the lens for ${blue} of ${frames} frames`);
});

test("paddling back turns calmly from the wave to the open sea", () => {
  for (const name of BREAKS) {
    const play = open(name);
    play.game.play(true);
    play.game.camera("first");
    const eyes = comfort(play);
    play.run(5, follow([[5, 0, -1]]), eyes.see);
    play.game.paddle();
    play.run(4, undefined, eyes.see);
    assert.ok(paddling(play));
  }
});

test("only the view from the eyes hides the head, and only the picture gets the other pose", () => {
  const play = open("bay"), { game, rider } = play;
  const frame = () => { game.draw({} as GPUTextureView, WIDE, 0); return rider.firstPerson; };
  play.run(0.1);
  assert.equal(frame(), false, "portrait");
  game.play(true);
  for (const camera of [...CAMERAS, "first"] as const) {
    game.camera(camera);
    play.run(0.5, undefined, ({ body }) => {
      assert.equal(rider.firstPerson, camera === "first", camera);
      const moved = Math.max(...body.map((p, i) => length(sub(p, rider.pose.position[i]!))));
      if (camera === "first") assert.ok(moved > 0.02); else assert.equal(moved, 0, camera);
    });
  }
  game.fitting = 0.4;
  assert.equal(frame(), false, "fitting room");
  game.fitting = undefined;
  assert.equal(frame(), true);
  game.play(false);
  assert.equal(frame(), false, "menu");
});

test("first person leaves the ride and its recording alone", () => {
  const poses = (["chase", "first"] as const).map((camera) => {
    const play = open("point");
    play.game.play(true);
    play.game.camera(camera);
    play.run(6, follow(RIDES["spins an air"]!));
    return play.rider.pose;
  });
  assert.deepEqual(poses[0]!.position, poses[1]!.position);
  assert.deepEqual(poses[0]!.rotation, poses[1]!.rotation);
});

test("a replay through the rider's eyes looks like the ride did, and the ghost keeps its head", async () => {
  const play = open("bay"), live: Shot[] = [];
  play.game.play(true);
  play.game.camera("first");
  const started = play.wave.time;
  play.run(10, follow(RIDES["misses a landing"]!), (shot) => live.push({ ...shot, t: play.wave.time - started }));
  play.game.play(false);
  const ride = play.events.find((e) => e.type === "bestRide")?.ride as BestRide;
  assert.ok(ride);

  const actor = person("woman"), { wave, renderer } = play;
  let view!: View;
  renderer.render = (_, v) => { view = v; };
  const reel = new Reel(renderer, wave, wake as never, true, async () => actor, () => {});
  const draw = (dt: number) => reel.draw({} as GPUTextureView, WIDE, dt);
  reel.command({ type: "restore", ride }, play.rider);
  reel.command({ type: "ghost", on: true }, play.rider);
  reel.command({ type: "open" }, play.rider);
  await new Promise((done) => setTimeout(done));
  assert.ok(reel.active);
  draw(0);
  assert.equal(actor.firstPerson, false);
  const settings = { angle: "Rider's eyes", rate: 1, paused: false } as const;
  reel.command({ type: "control", settings: { ...settings, seek: 0 } }, play.rider);
  let last: Vec3 | undefined, off = 0;
  const first = live.findIndex(({ t }) => t >= ride.startTime - started);
  for (let i = first; i < live.length && live[i]!.t < ride.take.duration; i++) {
    draw(i === first ? 0 : FRAME);
    assert.equal(actor.firstPerson, true);
    const gaze = ahead(view), was = live[i]!;
    if (last) assert.ok(degrees(gaze, last) <= 3, `turned at ${was.t}`);
    last = gaze;
    if (i < first + 30) continue;
    off = Math.max(off, degrees(gaze, ahead(was.view)));
  }
  assert.ok(off < 6, `${off.toFixed(1)} degrees away from the ride`);
  // Scrubbing back and forth lands on a whole picture every time.
  for (const seek of [6, 1, 6.9, 0]) {
    reel.command({ type: "control", settings: { ...settings, seek, paused: true } }, play.rider);
    draw(FRAME);
    assert.ok(view.eye.every(Number.isFinite) && actor.firstPerson);
  }
  reel.command({ type: "control", settings: { ...settings, angle: "Chase" } }, play.rider);
  draw(FRAME);
  assert.equal(actor.firstPerson, false);
  assert.equal(renderer.immersion, 0);
  reel.command({ type: "control", settings }, play.rider);
  draw(FRAME);
  reel.command({ type: "close" }, play.rider);
  assert.ok(actor.ghost && !actor.firstPerson);
});

for (const id of ["woman", "man"] as const) {
  test(`the lens stays out of the ${id}'s clothes and limbs`, () => {
    // A sliver of chest at the very edge of an air is too little to see.
    const clear = ({ cut, under, t }: Shot) => assert.ok(cut <= 6 || under > 0.3, `${cut} points at ${t.toFixed(2)} s`);
    const sea = open("bay", { id, clip: true });
    sea.game.play(true, true);
    sea.game.camera("first");
    sea.run(1, () => ({ pace: 1 }), clear);
    catchWave(sea, clear);
    sea.run(3, undefined, clear);
    const quick = open("bay", { id, clip: true });
    quick.game.playing = true;
    quick.game.camera("first");
    quick.run(6, (t) => t < 2 ? {} : t < 3.8 ? { steer: 1, press: true } : t < 4.9 ? {} : { steer: 1 }, clear);
  });
}
