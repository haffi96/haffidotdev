/** The rider on the run. Clips made from Booca All Sports motions are picked and mixed by what the board is doing, then
 * the legs, and the hand that grabs, are fitted to where the board really is. */
import { add, clamp, length, lerp, mad, normalize, qAxis, qConj, qIdentity, qMul, qRotate, qSlerp, scale, smoothstep, sub, type Quat, type Vec3 } from "@haffi/engine/math";
import type { Actor, ActorContext } from "@haffi/engine/renderer";
import { CAST, type RiderId } from "@haffi/engine/rider/cast";
import { eyesOf } from "@haffi/engine/rider/eyes";
import { loadModel } from "@haffi/engine/rider/mesh";
import { mirrorFigure, mixFigures, strapIn, TURNED, type Figure, type Motions, type Place } from "@haffi/engine/rider/motion";
import { reach, Tail } from "@haffi/engine/rider/ride";
import { Rider } from "@haffi/engine/rider/rider";
import { jointIndex, type Pose } from "@haffi/engine/rider/skeleton";
import { Tumble } from "@haffi/engine/sim/body";
import { equipment } from "@haffi/engine/world/equipment";
import { DUCK, HALF, outfit, PARTS, SOLE, STANCE, underHelmet } from "./kit.ts";
import { turnTo, type SnowFrame } from "./physics.ts";
import { height, normal } from "./piste.ts";

const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
const roll = (angle: number) => qAxis(Z, angle);
const J = jointIndex;
const CARRIES: Record<Exclude<typeof PARTS[number], "board">, number> = { helmet: J("head"), neck: J("neck"), footL: J("footL"), footR: J("footR"), shinL: J("shinL"), shinR: J("shinR") };

/** How much of a twist each part of the body takes. Legs stay with the board. */
const LEG = TURNED.map((name) => /^(thigh|shin|foot)/.test(name));
const TWIST = TURNED.map((name, i) => (LEG[i] ? 0 : ({ hips: 0.15, spine: 0.5, neck: 1.2, head: 1.35 }[name] ?? 1)));
/** Turns the body above the hips by an angle, as someone winding up for a spin does. */
const wind = (f: Figure, angle: number): Figure =>
  Math.abs(angle) < 0.01 ? f : { ...f, turns: f.turns.map((q, i) => (TWIST[i] ? qMul(qAxis(Y, angle * TWIST[i]), q) : q)) };
/** Lowers the hips towards the board. */
const sink = (f: Figure, by: number): Figure => ({ ...f, hips: [f.hips[0], f.hips[1] - by, f.hips[2]] });
/** How much each part keeps facing the way the rider looks while the board turns below. The waist is never in the picture. */
const STAY = TURNED.map((name, i) => (LEG[i] || name === "hips" ? 0 : name === "spine" ? 0.5 : 1));
/** Leans everything above the ankles by a turn. */
const tilt = (f: Figure, by: Quat): Figure => ({ ...f, hips: qRotate(by, f.hips), turns: f.turns.map((q, i) => (LEG[i] ? q : qMul(by, q))) });

/** Riding as the rider's own eyes see it: how far to sink, lean back, sit towards the tail and open the chest to the nose. */
const SINK = 0.26, SIT = 0.32, SLIDE = 0.38, OPEN = 0.45;
/** Where the front and back hand are held from the eyes: to the front hand's side, up and ahead. And how near a shoulder may come. */
const HAND: Vec3 = [0.28, -0.32, 0.52], BACK: Vec3 = [-0.3, -0.36, 0.48], CLEAR = 0.33;

/** Chooses the pose. It knows nothing of drawing, so tests can ask it for any moment. */
export class Moves {
  readonly #motions: Motions;
  /** Time in the carving clip by how far the board leans, going from toes to heels and back. */
  readonly #out: [angle: number, time: number][] = [];
  readonly #back: [angle: number, time: number][] = [];
  #now: Figure | undefined;
  #side: 1 | -1 = 1;
  #edge = 0; #trend = 0;
  #grab = 0; #whirl = 0; #float = 0; #wind = 0;
  #last = -1;
  /** Seen through the rider's own eyes. They ride lower and further back, with their hands out in front, or neither the
   * board nor the gloves would ever be in the picture. */
  inside = false;
  /** How far they are into that way of riding, so that nobody seen from outside snaps up straight. */
  #seat = 0;
  /** Share of a wide screen's width there is for the hands. */
  room = 1;
  #hands = 0;
  /** How far the body is turned back from the board, and the way it looks. */
  #still = 0; #ahead = qIdentity();
  /** Where the eyes are from the rider's place on the snow, without the jolts of a take-off or a landing. */
  #poise: Vec3 | undefined;
  /** The line of travel the pose is measured against, and the board that it stands on. */
  readonly frame: Place = { position: [0, 0, 0], rotation: qIdentity() };
  readonly board: Place = { position: [0, 0, 0], rotation: qIdentity() };

  constructor(motions: Motions) {
    this.#motions = motions;
    const length = motions.duration("carve");
    for (let i = 0; i <= 90; i++) {
      const t = (i / 90) * length, x = qRotate(motions.sample("carve", t).board, [1, 0, 0]);
      (i <= 45 ? this.#out : this.#back).push([Math.atan2(x[1], x[0]), t]);
      if (i === 45) this.#back.push([Math.atan2(x[1], x[0]), t]);
    }
  }
  reset() { this.#last = -1; this.#now = undefined; }

  /** The carving pose for a lean, positive over the toes. */
  #carve(lean: number) {
    const at = (list: [number, number][]) => {
      const falling = list[0]![0] > list[1]![0];
      const i = clamp(list.findIndex(([a]) => (falling ? a <= lean : a >= lean)), 1, list.length - 1);
      const [a, s] = list[i - 1]!, [b, t] = list[i]!;
      return this.#motions.sample("carve", lerp(s, t, clamp((lean - a) / (b - a || 1), 0, 1)) - 1e-5);
    };
    return mixFigures(at(this.#out), at(this.#back), 0.5 + 0.5 * Math.tanh(this.#trend * 1.2));
  }

  /** What the rider would do if they led with the left foot. */
  #pose(s: SnowFrame): Figure {
    const m = this.#motions, t = s.elapsed;
    if (s.airborne) {
      const through = s.air / Math.max(0.2, s.air + s.left);
      let f = m.sample("pop", 0.6 + Math.min(s.air * 0.95, 0.36));
      const way = this.#whirl * s.side;
      if (way > 0.8) f = mixFigures(f, m.sample("spin", 0.52 + 0.8 * through), smoothstep(0.8, 3.5, way));
      if (this.#grab > 0.01 && s.grab === "method") f = mixFigures(f, m.sample("method", lerp(0.5, 1.12, smoothstep(0, 1, this.#grab)) + 0.16 * clamp(s.grabbed - 0.4, 0, 1)), this.#grab);
      if (this.#grab > 0.01 && s.grab === "indy") {
        const tuck = m.sample("land", 0.37);
        f = mixFigures(f, { ...tuck, hips: [tuck.hips[0] * 0.8, tuck.hips[1] * 0.86, tuck.hips[2] - 0.05], board: qMul(roll(0.34), qAxis([1, 0, 0], -0.16)) }, this.#grab);
      }
      return f;
    }
    const lean = -this.#edge * s.side;
    let f = mixFigures(m.sample("ride", 0.1), this.#carve(lean), smoothstep(0.04, 0.34, Math.abs(lean)));
    f = mixFigures(f, m.sample("tuck", 0.5), s.tuck * (1 - 0.6 * smoothstep(0.2, 0.8, Math.abs(lean))));
    if (s.brake > 0.01) f = mixFigures(f, mixFigures(m.sample("brake", 1.1 + 0.9 * smoothstep(9, 2, s.speed)), mixFigures(m.sample("stand", 0.2), m.sample("ride", 0.1), 0.75), smoothstep(2, 0.3, s.speed)), s.brake);
    if (s.charge > 0.01) f = mixFigures(f, m.sample("pop", 0.12 + 0.26 * s.charge), smoothstep(0, 0.35, s.charge));
    if (s.landed < 1.05) f = mixFigures(f, m.sample("land", s.landed + 0.06), Math.sqrt(s.impact) * smoothstep(1.05, 0.55, s.landed));
    // The snow is never quite smooth, and nobody stands quite still.
    const chatter = smoothstep(4, 18, s.speed);
    return sink(f, 0.006 * Math.sin(t * 1.9) + chatter * (0.007 * Math.sin(t * 23) + 0.006 * Math.sin(t * 37 + 1)) + 0.02 * chatter);
  }

  update(pose: Pose, s: SnowFrame) {
    let dt = s.elapsed - this.#last;
    const jump = this.#last < 0 || dt < 0 || dt > 0.25;
    if (jump) { dt = 0; this.#now = undefined; this.#side = s.side; this.#edge = s.edge; this.#trend = this.#grab = this.#whirl = this.#float = this.#wind = this.#still = 0; this.#seat = Number(this.inside); }
    this.#last = s.elapsed;
    const ease = (rate: number) => 1 - Math.exp(-rate * dt);
    if (dt) this.#trend += ((-(s.edge - this.#edge) * s.side) / dt - this.#trend) * ease(8);
    this.#edge = s.edge;
    const reaching = s.airborne && s.grab && s.left > 0.22 && s.grabbed > 0;
    this.#grab = clamp(this.#grab + (reaching ? 5.2 : -4.6) * dt, 0, 1);
    this.#whirl += (s.whirl - this.#whirl) * ease(7);
    this.#float += ((s.airborne ? smoothstep(0.05, 0.4, s.above) : 0) - this.#float) * ease(s.airborne ? 8 : 16);
    // Shoulders go first into a spin, and come back against it to stop.
    this.#wind += ((s.airborne ? clamp(s.whirl * 0.09, -0.6, 0.6) : clamp(s.edge * 0.22, -0.2, 0.2)) - this.#wind) * ease(6);

    this.#seat = clamp(this.#seat + (this.inside ? 4 : -4) * dt, 0, 1);

    let want = this.#pose(s);
    if (s.airborne || s.brake > 0.5) want = wind(want, this.#wind * s.side * (1 - 0.75 * this.#seat));
    // On snow the board leans exactly as far as it is ridden.
    if (!s.airborne) want = { ...want, board: s.brake > 0.5 ? mixFigures({ ...want, board: roll(-s.edge * s.side) }, want, s.brake).board : roll(-s.edge * s.side) };
    if (s.side < 0) want = mirrorFigure(want);
    if (this.#now && this.#side !== s.side) {
      // The board came down backwards. What was behind is now in front, but nothing in the world has moved.
      const about = qAxis(Y, Math.PI), { hips, board, turns } = this.#now;
      this.#now = { hips: qRotate(about, hips), board: qMul(qMul(about, board), about), turns: turns.map((q) => qMul(about, q)) };
    }
    if (this.#seat) this.#steady(s, ease);
    this.#side = s.side;
    let f = this.#now = this.#now ? mixFigures(this.#now, want, ease(s.airborne ? 15 : 20)) : want;

    // To brake, rider and board swing across the hill together.
    const across = qAxis(Y, s.side * s.brake * 1.42), base = qMul(s.rotation, across);
    const up = qRotate(s.rotation, Y), { height: h } = pose.skeleton;
    // In the air the body keeps its path and the board comes up to it.
    const hang = scale(sub([0.1 * s.side, 0.66, -0.02], f.hips), h * this.#float);
    const dug = 0.118 * Math.abs(Math.sin(s.edge)) - 0.05 * smoothstep(0.1, 0.7, Math.abs(s.edge)) - 0.05 * s.deep;
    const at = add(mad(s.position, up, s.airborne ? 0 : Math.max(dug, -0.05)), qRotate(base, hang));
    let lie = qMul(base, f.board);
    if (this.#seat) {
      // A stiff board on rolling snow would dip its nose into it, right in front of the eyes.
      const under = (z: number) => { const p = add(at, qRotate(lie, [0, 0, z])); return height(p[0], p[2]) - p[1]; };
      lie = qMul(lie, qAxis(X, -clamp(under(HALF) / HALF, 0, 0.3 * this.#seat)));
      at[1] += clamp(Math.max(under(0.3), under(0.55)), 0, 0.12 * this.#seat);
    }
    Object.assign(this.board, { position: at, rotation: lie });
    const middle = mad(at, qRotate(this.board.rotation, Y), SOLE + 0.082 * h);
    Object.assign(this.frame, { position: middle, rotation: base });
    if (this.#seat) {
      const low = tilt(wind(sink(f, this.#seat * SINK * (1 - 0.5 * s.charge)), this.#seat * OPEN * s.side * (1 - s.brake)), qAxis(qRotate(qConj(across), X), -SIT * this.#seat));
      this.frame.position = mad(middle, qRotate(this.#ahead, mad(qRotate(across, sub(low.hips, f.hips)), Z, -SLIDE * this.#seat)), h);
      f = { ...low, hips: f.hips, turns: low.turns.map((q, i) => (STAY[i] ? qMul(qAxis(Y, this.#seat * this.#still * STAY[i]!), q) : q)) };
    }
    const stand = () => { strapIn(pose, f, this.frame, this.ankles(h, s.side)); if (this.#seat) this.#guard(pose, s); };
    stand();
    if (this.#seat) {
      // The body hangs from steady eyes. Were only the camera steadied, the chest would pass through it.
      const eye = sub(eyesOf(pose), s.position);
      this.#poise = this.#poise && !jump ? add(this.#poise, scale(sub(eye, this.#poise), ease(20))) : eye;
      this.frame.position = mad(this.frame.position, sub(this.#poise, eye), this.#seat);
      stand();
    } else this.#poise = undefined;

    if (this.#grab > 0.05 && s.grab) {
      // The front hand takes the heel edge for a method, the back hand the toe edge for an indy.
      const front = s.grab === "method", S = front === s.side > 0 ? "L" : "R", m = S === "L" ? 1 : -1;
      const edge = add(this.board.position, qRotate(this.board.rotation, [s.side * (front ? 0.15 : -0.15), 0.03, front ? 0.09 : -0.07]));
      const upper = J(`upperArm${S}`), lower = J(`foreArm${S}`), hand = J(`hand${S}`), share = smoothstep(0.35, 0.95, this.#grab);
      const wrist = mad(edge, normalize(sub(pose.position[upper]!, edge)), 0.085 * h), held = pose.rotation[hand]!, twist = qMul(qConj(pose.rotation[lower]!), held);
      const line = normalize(sub(pose.position[hand]!, pose.position[upper]!)), out = sub(pose.position[lower]!, pose.position[upper]!);
      const pole = normalize(add(mad(out, line, -(out[0] * line[0] + out[1] * line[1] + out[2] * line[2])), scale(qRotate(pose.rotation[J("chest")]!, [m * 0.5, 0, -1]), 0.05)));
      reach(pose, upper, lower, hand, add(scale(pose.position[hand]!, 1 - share), scale(wrist, share)), pole, [-0.1 * m, 0, -1]);
      pose.set(hand, qMul(pose.rotation[lower]!, twist));
      for (const name of ["index", "middle", "ring", "little"]) for (const k of [1, 2]) pose.bend(J(`${name}${k}${S}`), qAxis(Z, -m * lerp(0.5, 1.1, share)));
      for (const k of [1, 2]) pose.follow(J(`thumb${k}${S}`));
    }
  }

  /** In the air the body keeps looking where it lands, and only the board and the legs spin. */
  #steady(s: SnowFrame, ease: (rate: number) => number) {
    const nose = qRotate(s.rotation, Z), off = s.speed > 2 ? turnTo(Math.atan2(s.velocity[0], s.velocity[2]), Math.atan2(nose[0], nose[2])) : 0;
    if (s.airborne) this.#still = -off;
    // Landed backwards, the chest swings across the front to face the other way.
    else this.#still = (this.#side === s.side ? this.#still : s.side * Math.abs(this.#still)) * (1 - ease(11));
    this.#ahead = qMul(s.rotation, qAxis(Y, -off));
    this.#hands += ((s.airborne ? 0.95 : 0.8) - this.#hands) * ease(6);
  }

  /** Holds both hands where the rider can see them, one on either side of the nose of the board. */
  #guard(pose: Pose, s: SnowFrame) {
    const { height: h } = pose.skeleton, look = qMul(this.#ahead, qAxis(Y, 0.07 * this.#whirl)), share = this.#hands * this.#seat;
    // A head held up, not buried in the front shoulder as some clips have it.
    pose.set(J("neck"), qSlerp(pose.rotation[J("neck")]!, look, 0.7 * this.#seat));
    pose.set(J("head"), qSlerp(pose.rotation[J("head")]!, look, this.#seat));
    // Above and ahead of the collar as the rider looks, however far body and neck lean. Folded up for a grab it comes closer.
    const carry = add(pose.position[J("neck")]!, qRotate(look, scale([0, 0.115 + 0.04 * this.#float, 0.065 + 0.05 * Math.max(this.#grab, this.#float)], h)));
    pose.position[J("head")] = mad(pose.position[J("head")]!, sub(carry, pose.position[J("head")]!), this.#seat);
    const eye = eyesOf(pose);
    for (const front of [true, false]) {
      const S = front === s.side > 0 ? "L" : "R", m = S === "L" ? 1 : -1;
      const [out, down, ahead] = front ? HAND : BACK;
      const upper = J(`upperArm${S}`), lower = J(`foreArm${S}`), hand = J(`hand${S}`), was = pose.position[hand]!;
      // The hand inside a turn goes down towards the snow, and the other up. A tuck brings them together.
      const to = add(eye, qRotate(look, scale([s.side * out * this.room * (1 + 0.5 * Math.abs(s.edge) - 0.3 * s.tuck), down - m * 0.16 * s.edge + 0.05 * s.tuck, ahead], h)));
      const twist = qSlerp(qMul(qConj(pose.rotation[lower]!), pose.rotation[hand]!), qIdentity(), 0.5 * this.#seat), off = sub(pose.position[upper]!, eye);
      // A shoulder this close to the lens would be cut open by it.
      if (length(off) < CLEAR * this.#seat) pose.position[upper] = mad(eye, normalize(add(off, [0, -0.08, 0])), CLEAR * this.#seat);
      // What is left of the clip's own movement keeps them alive.
      reach(pose, upper, lower, hand, add(scale(was, 1 - share), scale(to, share)), qRotate(look, [m * 0.7, -1, 0]), [-0.1 * m, 0, -1]);
      pose.set(hand, qMul(pose.rotation[lower]!, twist));
      for (const name of ["index", "middle", "ring", "little"]) for (const k of [1, 2]) pose.bend(J(`${name}${k}${S}`), qAxis(Z, -m * 0.35));
      for (const k of [1, 2]) pose.follow(J(`thumb${k}${S}`));
    }
  }

  /** Where the bindings hold the ankles. The front foot is at the nose, whichever it is. */
  ankles(h: number, side: 1 | -1): Record<"L" | "R", Place> {
    const { position, rotation } = this.board;
    const at = (end: number): Place => ({
      position: add(position, qRotate(rotation, [0, SOLE + 0.082 * h, end * STANCE])),
      rotation: qMul(rotation, qAxis(Y, side * (-90 + end * DUCK) * (Math.PI / 180))),
    });
    return side > 0 ? { L: at(1), R: at(-1) } : { R: at(1), L: at(-1) };
  }
}

export type Snowboarder = Actor & { update(s: SnowFrame): void; /** Seen through the rider's own eyes, without the helmet in the way. */ inside(on: boolean, aspect?: number): void; readonly first: boolean; pose: Pose; board: Place; /** Where falling limbs hit the snow in the last frame. */ hits: { at: Vec3; speed: number }[] };

export async function snowboarder(c: ActorContext, id: RiderId, motions: Motions, ghost = false): Promise<Snowboarder> {
  const who = CAST[id];
  const [rider, kit] = await Promise.all([
    loadModel(`${id}-snow`).then((model) => Rider.create(c, who, model, { board: false, fits: underHelmet(who) })), equipment(c, outfit(who), ghost),
  ]);
  rider.ghost = ghost;
  rider.light = { sky: 1, sun: 1, wet: 0, snow: 1 };
  const moves = new Moves(motions), tail = new Tail(), { pose } = rider, h = who.build.height;
  let fall: Tumble | undefined, last = 0, board = moves.board, was: Vec3 = [0, 0, 0];
  const hits: Snowboarder["hits"] = [];
  return {
    pose, hits,
    get board() { return board; },
    get first() { return moves.inside; },
    update(s) {
      const dt = s.elapsed - last;
      last = s.elapsed;
      hits.length = 0;
      if (s.fallen >= 0 && dt >= 0 && dt < 0.25) {
        fall ??= new Tumble({ height, normal }, pose, (p) => {
          // Whoever catches an edge is thrown over it.
          const over = Math.max(0, p[1] - s.position[1]) * 0.24 * Math.min(1, s.speed / 6);
          return add(scale(s.velocity, 1.35 + over), [0, 0.8, 0]);
        }, 2 * STANCE);
        fall.pull = add(s.position, [0, 0.25, 0]);
        for (let left = Math.min(dt, 0.1); left > 1e-4; left -= 1 / 120) { fall.step(Math.min(left, 1 / 120)); hits.push(...fall.hits.map((hit) => ({ ...hit }))); }
        fall.write(pose);
        board = fall.board(SOLE + 0.082 * h);
        moves.reset();
      } else {
        fall = undefined;
        moves.update(pose, s);
        board = moves.board;
      }
      tail.shift(sub(s.position, was));
      was = [...s.position];
      if (dt > 0) tail.update(pose, scale(s.velocity, -0.45), Math.min(dt, 0.05));
      const at = (joint: number): Place => ({ position: pose.position[joint]!, rotation: pose.rotation[joint]! });
      kit.update(PARTS.map((name) => (name === "board" ? board : at(CARRIES[name]))));
      const smile = s.finished || s.landed < 1.5 && s.trick && s.elapsed > 1 && s.impact > 0.2 ? 0.9 : s.fallen >= 0 ? 0 : s.airborne ? 0.6 : 0.15;
      rider.mood.smile += (smile - rider.mood.smile) * 0.06;
      rider.mood.wind = clamp(s.speed / 16, 0.1, 1);
    },
    inside(on, aspect = 1.78) { moves.inside = on; moves.room = clamp(0.36 + 0.36 * aspect, 0.5, 1); rider.firstPerson = on; kit.hide(on ? [PARTS.indexOf("helmet"), PARTS.indexOf("neck")] : []); },
    prepare(queue) { rider.prepare(queue); kit.prepare(queue); },
    shadow(pass) { rider.shadow(pass); kit.shadow(pass); },
    draw(pass) { rider.draw(pass); kit.draw(pass); },
  };
}
