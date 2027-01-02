/** Surfing through the rider's own eyes, from paddling out to the wash after a fall. */
import { add, clamp, cross, dot, length, lerp, mad, mix3, normalize, qAxis, qBasis, qBetween, qConj, qMul, qRotate, scale, smoothstep, sub, type Vec3 } from "@haffi/engine/math";
import type { View } from "@haffi/engine/renderer";
import { eyesOf, FirstPerson } from "@haffi/engine/rider/eyes";
import { reach } from "@haffi/engine/rider/ride";
import type { Rider } from "@haffi/engine/rider/rider";
import { jointIndex, JOINTS, PARENT, Pose } from "@haffi/engine/rider/skeleton";
import { surfacePoint, type Breaker } from "@haffi/engine/surface/breaker";
import { TROUGH } from "@haffi/engine/surface/profile";
import type { Ocean } from "./ocean.ts";
import type { Surfer } from "./surfer.ts";

type Model = Pick<Rider, "pose" | "board">;

/** One moment of a ride, live or from a recording. */
export type Moment = {
  rider: Model;
  time: number;
  aspect: number;
  /** Where the rider's weight is, and how it moves over the wave. */
  focus: Vec3; way: Vec3;
  /** Where the board points, or is about to. */
  nose: Vec3;
  /** Column of the wave under the board. */
  u: number;
  /** How far the lip has closed over the rider, 0 to 1. */
  cover: number;
  air: boolean; fallen: boolean;
  /** From lying down (0) to up on the feet (1), and from the open sea (0) to the breaking wave (1). */
  standing: number; face: number;
};

const J = Object.fromEntries(JOINTS.map((name) => [name, jointIndex(name)])) as Record<string, number>;
const LEGS = new Set(JOINTS.flatMap((name, i) => (/^(thigh|shin|foot|toes)/.test(name) ? [i] : [])));
const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
/** How far down a surfer looks when nothing else is going on: the line ahead, with the nose of the board below it. */
const DOWN = 0.42;
const GRAVITY = 9.81;
/** Clear water in front of the lens, metres. */
const ROOM = 0.32;

/** The lens. Wide, so that hands and board stay in the picture, but no wider across on a very wide screen. */
export const surfLens = (aspect: number) =>
  lerp(1.56, 1.33, clamp((aspect - 0.5) / 1.28, 0, 1)) - 0.1 * clamp((aspect - 1.78) / 0.4, 0, 1);

/**
 * Where the head goes when seen from within. From outside, a surfer hangs over the front foot with the arms wide, and
 * from in there board and hands are all out of the picture. So the rider sits back over the middle of the board, and a
 * little lower.
 */
const sitBack = (pose: Pose, { position, rotation }: Model["board"]): Vec3 => {
  const head = pose.position[J.head!]!, from = sub(head, position), far = length(from);
  const nose = qRotate(rotation, Z), left = qRotate(rotation, X);
  const back = mad(scale(nose, -0.16 - dot(from, nose)), left, -0.6 * dot(from, left));
  return mad(add(head, back), from, lerp(0.1, -0.28, smoothstep(0.6, 1.15, far / pose.skeleton.height)) / far);
};

/** Moves a hand, and turns its palm and fingers with the forearm. */
const bend = (pose: Pose, upper: number, lower: number, hand: number, to: Vec3, pole: Vec3) => {
  const turns = pose.rotation, was = qConj(turns[lower]!);
  reach(pose, upper, lower, hand, to, pole, [hand === J.handL ? -0.1 : 0.1, 0, -1]);
  const turn = qMul(turns[lower]!, was);
  for (let i = hand; i < JOINTS.length && (i === hand || PARENT[i]! >= hand); i++) {
    turns[i] = qMul(turn, turns[i]!);
    pose.follow(i);
  }
};

/** Moves the body under a head at `to`. Feet stay on the board, and the front arm points down the line by `point`. */
const under = (pose: Pose, { position: board, rotation }: Model["board"], to: Vec3, ahead: Vec3, point: number) => {
  const p = pose.position, turns = pose.rotation, tall = pose.skeleton.height;
  const deck = qRotate(rotation, Y), left: Vec3 = [ahead[2], 0, -ahead[0]], right = scale(left, -1);
  const head = p[J.head!]!, hips = p[J.hips!]!;
  const limbs = (["L", "R"] as const).map((S) => {
    const [thigh, shin, foot, upper, lower, hand] = ["thigh", "shin", "foot", "upperArm", "foreArm", "hand"].map((name) => J[name + S]!) as [number, number, number, number, number, number];
    return { S, thigh, shin, foot, upper, lower, hand, heel: p[foot]!, sole: turns[foot]!, knee: p[shin]!, shoulder: p[upper]!, elbow: p[lower]!, grip: p[hand]! };
  });
  // The back turns about the hips, which give way by as much as is left.
  let spine = normalize(sub(to, mad(hips, sub(to, head), 0.45)));
  // Leaning back in a tuck, keep the lap out of the picture.
  spine = normalize(mad(spine, ahead, Math.max(0, -0.1 - dot(spine, ahead))));
  let turn = qBetween(normalize(sub(head, hips)), spine);
  p[J.hips!] = mad(to, spine, -length(sub(head, hips)));
  // While the board spins under a steady gaze the shoulders stay with the eyes. Looking back would be through the neck.
  const face = qRotate(qMul(turn, turns[J.chest!]!), Z), level = Math.hypot(face[0], face[2]);
  const off = Math.atan2(dot(face, left), dot(face, ahead));
  turn = qMul(qAxis(spine, (Math.sin(off) - off) * smoothstep(0.2, 0.6, level) * Math.sign(spine[1])), turn);
  for (let i = 1; i < JOINTS.length; i++) {
    if (!LEGS.has(i)) turns[i] = qMul(turn, turns[i]!);
    pose.follow(i);
  }
  for (const l of limbs) {
    reach(pose, l.thigh, l.shin, l.foot, l.heel, sub(l.knee, mix3(p[l.thigh]!, l.heel, 0.5)), Z);
    turns[l.foot] = l.sole;
    pose.follow(J[`toes${l.S}`]!);

    // A hand at the board stays there. A free one goes with its shoulder.
    const free = smoothstep(0.2, 0.42, dot(sub(l.grip, board), deck)), shift = sub(p[l.upper]!, l.shoulder);
    let target = mad(l.grip, shift, free), pole = sub(l.elbow, mix3(l.shoulder, l.grip, 0.5));
    if (l.S === "R") {
      // Low in the picture, whatever the legs are doing, but never across the body.
      const line = add(to, scale(add(mad(scale(ahead, 0.47), right, 0.21), [0, -0.25, 0]), tall));
      const w = point * free * smoothstep(-0.7, -0.2, -dot(ahead, qRotate(turns[J.chest!]!, X)));
      target = mix3(target, line, w);
      pole = mix3(pole, mad([0, -1, 0], right, 0.5), w);
    }
    // Arms swing past in spins. They pass below the eyes, not in front of them.
    const off = sub(target, to), before = dot(off, ahead), low = -0.2 - 0.3 * Math.max(0, before);
    if (off[1] > low) target = mix3(target, [target[0], to[1] + low, target[2]], free * smoothstep(-0.2, 0.05, before));
    bend(pose, l.upper, l.lower, l.hand, target, pole);
  }
};

/** Each stroke reaches a little further ahead and closer in than it has to, so that the hands come into the picture. */
const reachOut = (pose: Pose, { position, rotation }: Model["board"], amount: number, aspect: number) => {
  const nose = qRotate(rotation, Z), left = qRotate(rotation, X), { position: p, skeleton: { height } } = pose;
  for (const [S, side] of [["L", 1], ["R", -1]] as const) {
    const [upper, lower, hand] = [J[`upperArm${S}`]!, J[`foreArm${S}`]!, J[`hand${S}`]!];
    const far = amount * smoothstep(0.4, 0.8, dot(sub(p[hand]!, position), nose) / height);
    if (!far) continue;
    const pole = sub(p[lower]!, mix3(p[upper]!, p[hand]!, 0.5));
    bend(pose, upper, lower, hand, mad(mad(p[hand]!, nose, 0.17 * far), left, -side * lerp(0.13, 0.05, clamp(aspect, 0, 1)) * far), pole);
  }
};

export class Eyes {
  readonly #wave: Breaker;
  readonly #person: FirstPerson;
  readonly #motion: number;
  /** The rider as seen from within. Everyone else, and every recording, keeps the other one. */
  #body?: Pose;
  /** Only the place and direction of the head, which the camera turns further than the neck does. */
  #head?: Pose;
  #last = -Infinity;
  #want: Vec3 = X;
  #ahead: Vec3 = X;
  #from: "board" | "weight" = "board";
  #carry: Vec3 = [0, 0, 0];
  #clearance: Vec3 = [0, 0, 0];
  #loose = 0;
  /** How far the eyes are held up over whitewater, metres. */
  #lift = 0;
  #under = 0;
  #spray = 0;
  #sink = 0;
  #sunk = false;
  #dunk = 0;
  #gap = 1;
  #low = surfacePoint();
  #high = surfacePoint();

  constructor(wave: Breaker, reduced = false) {
    this.#wave = wave;
    this.#motion = reduced ? 0 : 1;
    this.#person = new FirstPerson(reduced, { turn: 6.5, fastest: 3, lean: 0.24, tip: 0.12 });
  }

  /** Forgets the last picture, for a cut to another place. */
  cut() { this.#last = -Infinity; }
  /** Water on the lens, and how far under water the eyes are, both 0 to 1. */
  get lens() { return this.#spray * this.#motion; }
  get under() { return Math.max(this.#under, 0.6 * this.#dunk); }

  /** Nobody can look back over their own feet lying down. Until the eyes catch up with a sharp turn, the board waits. */
  heading(wanted: number) { return this.#within(wanted, 0.25); }

  #within(wanted: number, most: number) {
    if (this.#last === -Infinity) return wanted;
    const seen = Math.atan2(this.#ahead[0], this.#ahead[2]), off = wanted - seen;
    return seen + clamp(Math.atan2(Math.sin(off), Math.cos(off)), -most, most);
  }

  /** Lying on the board, looking over its nose. Holding Catch can turn the board right round, which the eyes do calmly. */
  paddle(rider: Model, ocean: Ocean, time: number, aspect: number): View {
    const [, lift] = qRotate(rider.board.rotation, Z), to = this.#within(ocean.heading, 0.34);
    const nose: Vec3 = [Math.sin(to), lift, Math.cos(to)];
    return this.#see({ rider, time, aspect, focus: rider.board.position, way: nose, nose, u: 0, cover: 0, air: false, fallen: false, standing: 0, face: 0 },
      (eye) => ocean.sea.sample(eye[0], eye[2]).position[1] + 0.24);
  }

  ride(rider: Model, surfer: Surfer, aspect: number, standing = 1, face = 1): View {
    const { board, focus } = surfer, { time } = this.#wave;
    // Look into a turn before the board gets there.
    const into = clamp(board.turning * 0.1 + surfer.lean * 0.22, -0.25, 0.25);
    const nose = board.airborne ? board.nose : mad(board.nose, board.left, into);
    return this.watch({
      rider, time, aspect, focus: focus.position, way: board.manned ? board.velocity : focus.velocity, nose: standing < 1 ? qRotate(rider.board.rotation, Z) : nose,
      u: board.contact.u, cover: surfer.enclosure, air: board.airborne, fallen: !board.manned, standing, face,
    });
  }

  watch(m: Moment) { return this.#see(m); }

  /** Trades the rider's pose for the one seen from within. Call it again after drawing to trade back. */
  swap({ pose }: Model) {
    const body = this.#body;
    if (!body) return;
    for (let i = 0; i < JOINTS.length; i++) {
      [pose.position[i], body.position[i]] = [body.position[i]!, pose.position[i]!];
      [pose.rotation[i], body.rotation[i]] = [body.rotation[i]!, pose.rotation[i]!];
    }
  }

  #see(m: Moment, floor?: (eye: Vec3) => number): View {
    const { rider, time, aspect } = m;
    let dt = time - this.#last;
    const cut = !(dt >= 0 && dt <= 0.3);
    if (cut) { dt = this.#under = this.#dunk = this.#spray = this.#sink = 0; this.#person.cut(); }
    this.#last = time;
    const ease = (rate: number) => (cut ? 1 : 1 - Math.exp(-dt * rate));
    if (this.#body?.skeleton !== rider.pose.skeleton) {
      this.#body = new Pose(rider.pose.skeleton);
      this.#head = new Pose(rider.pose.skeleton);
    }
    const body = this.#body!, head = this.#head!;
    for (let i = 0; i < JOINTS.length; i++) {
      body.position[i] = rider.pose.position[i]!;
      body.rotation[i] = rider.pose.rotation[i]!;
    }
    // Landings and take-offs change what there is to look at in an instant. The eyes start and stop more gently.
    const gaze = this.#want = normalize(mix3(this.#want, normalize(this.#gaze(m)), ease(14)));
    if (cut) this.#ahead = normalize([gaze[0], 0, gaze[2]]);
    const ahead = this.#ahead;
    const rides = !m.fallen && m.standing > 0;

    // Off the board, limbs and head go everywhere. The eyes settle just above the chest and let the body tumble.
    this.#loose += ((m.fallen ? 1 : 0) - this.#loose) * ease(5);
    let neck = body.position[J.head!]!;
    if (!m.fallen && m.standing < 1) neck = add(neck, qRotate(rider.board.rotation, [0, 0.05 * (1 - m.standing), -0.06 * (1 - m.standing)]));
    if (rides) neck = mix3(neck, sitBack(body, rider.board), m.standing);
    head.position[J.head!] = this.#loose > 0.01 ? mix3(neck, add(mad(m.focus, ahead, 0.16), [0, 0.34, 0]), this.#loose) : neck;
    const side = normalize(cross(Y, ahead));
    head.rotation[J.head!] = qBasis(side, Y, ahead);

    // In the air a body turns about its weight, on the water about the board. Change over without a jump.
    const from = m.air || m.fallen ? "weight" : "board";
    const anchor = from === "weight" ? m.focus : rider.board.position;
    if (cut) this.#carry = [0, 0, 0];
    else if (from !== this.#from) {
      const other = from === "weight" ? rider.board.position : m.focus;
      this.#carry = add(this.#carry, sub(other, anchor));
    }
    this.#from = from;
    this.#carry = scale(this.#carry, Math.exp(-dt * 5));

    const deck = qRotate(rider.board.rotation, Y);
    const up = m.air || m.fallen ? Y : normalize(mix3(deck, sub(body.position[J.chest!]!, rider.board.position), m.standing));
    const view = this.#person.view({ pose: head, body: add(anchor, this.#carry), gaze, up, time, aspect });
    const look = sub(view.target, view.eye), flat = Math.hypot(look[0], look[2]) || 1;
    this.#ahead = [look[0] / flat, 0, look[2] / flat];
    let eye = view.eye;
    if (floor) eye = [eye[0], Math.max(eye[1], floor(eye)), eye[2]];
    const froth = m.fallen || m.air || !m.face ? 0 : this.#froth() * m.face;
    this.#lift += (1.5 * froth - this.#lift) * ease(7);
    eye = this.#clear([eye[0], eye[1] + this.#lift, eye[2]], m, cut, dt);
    // The eyes are steadier than the head. Hang the body from them, so that the arms do not shake instead.
    if (!m.fallen && m.standing < 0.25) reachOut(body, rider.board, smoothstep(0.25, 0, m.standing), aspect);
    if (rides) under(body, rider.board, mix3(neck, add(head.position[J.head!]!, sub(sub(eye, eyesOf(head)), [0, this.#lift, 0])), m.standing), this.#ahead, m.standing * (m.air ? 0.5 : 0.78));
    this.#wet(m, eye, froth, dt);
    return { eye, target: add(eye, look), up: view.up, heading: m.standing ? Math.PI / 2 : undefined, fov: surfLens(aspect) };
  }

  /** What is worth looking at. */
  #gaze(m: Moment): Vec3 {
    const { way, nose, focus } = m;
    if (m.fallen) return [this.#ahead[0], -0.2, this.#ahead[2]];
    if (m.air) {
      // The place to come down on, however the body turns meanwhile.
      const drop = Math.max(0.5, focus[1] - this.#wave.options.height * 0.5);
      const left = (way[1] + Math.sqrt(Math.max(0, way[1] * way[1] + 2 * GRAVITY * drop))) / GRAVITY;
      const far = Math.max(2, Math.hypot(way[0], way[2]) * left);
      const flat = normalize([Math.max(way[0], 2), 0, way[2]]);
      return [flat[0], -clamp(drop / far, 0.3, 0.85), flat[2]];
    }
    const level = (v: Vec3) => normalize([v[0], 0, v[2]]);
    const lying = add(level(nose), [0, clamp(nose[1] * 0.6, -0.3, 0.4) - 0.22, 0]);
    if (!m.standing) return lying;
    // Water runs up the face under the board, so it points further down than it travels. Look in between, and always
    // some way down the line, or a stall and a slide would throw the eyes about.
    const line = level(mix3(level([Math.max(way[0], 0) + 4, 0, way[2] * 0.75]), level(nose), 0.33));
    line[1] = clamp(way[1] * 0.05, -0.12, 0.35) + 0.3 * Math.min(0, nose[1] + 0.1) - DOWN;
    // Under the lip, the way out.
    const mouth: Vec3 = [this.#wave.front + 3, this.#wave.options.height * 0.3, this.#wave.options.height * 0.45];
    const exit = normalize(sub(mouth, focus));
    const riding = mix3(normalize(line), [exit[0], exit[1] - 0.3, exit[2]], 0.75 * m.cover);
    // A tall screen has less room at the sides. Look a little off the wave, to keep the front arm and the nose.
    riding[2] += 0.1 * clamp((1 - m.aspect) * 1.9, 0, 1);
    // Jumping up, a glance at the board.
    return mad(mix3(lying, riding, m.standing), Y, -0.8 * m.standing * (1 - m.standing));
  }

  /** Keeps the eyes out of the face and the lip. */
  #clear(eye: Vec3, m: Moment, cut: boolean, dt: number): Vec3 {
    if (!m.face) { this.#clearance = [0, 0, 0]; return eye; }
    let moved = eye;
    this.#gap = 1;
    for (const [near, u] of [[this.#high, 58], [this.#low, Math.min(40, m.u)]] as const) {
      near.u = u;
      this.#wave.nearest(moved, near);
      const off = sub(moved, near.position), gap = dot(off, near.normal);
      if (length(off) < 1.5) this.#gap = Math.min(this.#gap, gap);
      // The sheet folds over itself. Never push through to the far side of the curl.
      const side = near === this.#high ? smoothstep(-0.5, 0, gap) : 1;
      if (gap < ROOM) moved = mad(moved, near.normal, (ROOM - gap) * side * m.face * smoothstep(2, 1, length(off)));
    }
    const correction = sub(moved, eye), gap = length(sub(correction, this.#clearance));
    // Going down fast, the surface comes up fast.
    const fast = (m.fallen ? 14 : 5) * dt;
    this.#clearance = cut || !gap ? correction : mix3(this.#clearance, correction, Math.min(1 - Math.exp(-dt * (m.fallen ? 60 : 20)), fast / gap));
    return add(eye, this.#clearance);
  }

  /**
   * How high whitewater is piled up in front of the lens, 0 to 1. Only the picture has these piles, so what the board
   * rides on does not know of them. This follows how the water is drawn.
   */
  #froth() {
    const { phase, foam, u } = this.#low;
    const broken = smoothstep(1.5, 2.7, phase) * smoothstep(0.35, 0.9, foam);
    const landing = smoothstep(0.9, 1.3, phase) * smoothstep(0.4, 0.95, foam) * (1 - smoothstep(TROUGH + 2, TROUGH + 8, u));
    return Math.max(broken, landing * 0.8);
  }

  /** Spray from landings, whitewater and the lip, and the sea closing over a fallen surfer. */
  #wet(m: Moment, eye: Vec3, froth: number, dt: number) {
    const { foam, position } = this.#high;
    this.#spray *= Math.exp(-dt * 1.8);
    if (this.#sink && !m.air && !m.fallen) this.#spray = Math.max(this.#spray, 0.4 * smoothstep(3, 10, this.#sink));
    this.#sink = m.air ? Math.max(0, -m.way[1]) : 0;
    const far = length(sub(eye, position)), mist = Math.max(0.4 * froth, m.face * 0.3 * foam * smoothstep(1.6, 0.2, far));
    this.#spray += Math.max(0, mist - this.#spray) * (1 - Math.exp(-dt * 6));
    // Cutting back from the flats goes through the falling lip. For a blink there is nothing but water.
    const gap = far < 1.2 ? dot(sub(eye, position), this.#high.normal) : 1;
    const through = m.air || m.fallen ? 0 : m.face * smoothstep(0.3, 0.12, gap) * smoothstep(-0.8, -0.5, gap);
    this.#dunk = Math.max(this.#dunk * Math.exp(-dt * 8), through);
    this.#spray = Math.max(this.#spray, 0.5 * through);
    // Once the sea has a surfer, it keeps them until they are back on the board.
    if (!m.fallen) this.#sunk = false;
    else if (dot(sub(m.focus, this.#low.position), this.#low.normal) < 0.3 || this.#gap < 0.1) this.#sunk = true;
    this.#under += (Number(this.#sunk) - this.#under) * (1 - Math.exp(-dt * (this.#sunk ? 9 : 2.5)));
  }
}
