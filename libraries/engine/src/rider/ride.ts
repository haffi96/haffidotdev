/** Stands a rider on a board: feet stay on the deck, hips lead, the head looks ahead, the arms balance. */
import {
  add, clamp, cross, dot, length, lerp, mad, mix3, normalize, qAxis, qBasis, qBetween, qConj, qMul, qRotate, qSlerp, scale, smoothstep, sub,
  type Quat, type Vec3,
} from "../math.ts";
import { blendClip } from "../animation.ts";
import { boardReleases, type BoardRelease } from "../sim/kickflip.ts";
import * as clips from "./actions.ts";
import { JOINTS, type Pose } from "./skeleton.ts";

export type BoardMotion = {
  /** Seconds since rebound, takeoff or touchdown. Omit inactive events. */
  lip?: number;
  air?: number;
  land?: number;
  /** Landing strength, 0 to 1. */
  impact?: number;
  /** Signed rail load and leg compression in flight. */
  carve?: number;
  fold?: number;
  /** Signed reach from tail (-1) to nose (1), and progress through a foot flick (0 to 1). */
  trick?: number;
  kick?: number;
  release?: BoardRelease;
};

const motionOffsets = (m?: BoardMotion) => {
  const out = { rise: 0, shift: 0, turn: 0, tilt: 0, frontUp: 0, backUp: 0, frontAlong: 0, backAlong: 0, flick: 0, scoop: 0 };
  if (m?.carve) {
    blendClip(out, clips.drive, Math.abs(m.carve), 1, true);
    out.turn *= Math.sign(m.carve);
    out.tilt *= Math.sign(m.carve);
  }
  if (m?.fold) blendClip(out, clips.float, m.fold, 1, true);
  if (m?.lip !== undefined) blendClip(out, clips.lip, m.lip);
  if (m?.air !== undefined) blendClip(out, clips.pop, m.air);
  if (m?.land !== undefined) blendClip(out, clips.land, m.land, clamp(m.impact ?? 1, 0, 1));
  if (m?.trick) blendClip(out, m.trick > 0 ? clips.nose : clips.tail, Math.abs(m.trick), 1, true);
  if (m?.kick) blendClip(out, clips[m.release === "shove" || m.release === "tre" ? m.release : "kick"], m.kick, 1, true);
  return out;
};

export type Stance = {
  motion?: BoardMotion;
  board: Vec3;
  boardRotation: Quat;
  /** The direction the rider's body stands along. Between the board's deck and straight up. */
  up: Vec3;
  /** 1 faces the board's left side (right foot forward), -1 its right side. */
  side: 1 | -1;
  /** 0 tall, 1 folded into the barrel. */
  crouch: number;
  /** Turning effort, -1 to 1. Positive leans towards the board's left. */
  lean: number;
  /** World point to look at. */
  look: Vec3;
  /** Water beside the back shoulder, with flow measured relative to the rider. */
  trail: ((shoulder: Vec3) => { position: Vec3; normal: Vec3; drift: Vec3 }) | undefined;
  /** How firmly the back hand holds the rail, 0 to 1. */
  grab?: number;
  /** Arms with weight of their own, carried from frame to frame. */
  arms?: Arms;
  time: number;
};

/** Hands on springs: they swing wide in turns, lag in spins and drop on landings. */
export class Arms {
  #hands: Record<string, { p: Vec3; v: Vec3 }> = {};
  dt = 0;

  follow(side: string, target: Vec3): Vec3 {
    const h = this.#hands[side];
    if (!h) {
      this.#hands[side] = { p: target, v: [0, 0, 0] };
      return target;
    }
    if (this.dt <= 0) return h.p;
    // Critically damped motion relative to the shoulder. Travelling down the
    // line at constant speed must not pull either arm behind the rider.
    const rate = 28;
    const decay = Math.exp(-rate * this.dt);
    const gap = sub(h.p, target);
    const drift = mad(h.v, gap, rate);
    const off = scale(mad(gap, drift, this.dt), decay);
    h.v = scale(mad(h.v, drift, -rate * this.dt), decay);
    h.p = mad(target, off, Math.min(1, 0.065 / (length(off) || 1)));
    return h.p;
  }
}

const J = Object.fromEntries(JOINTS.map((name, i) => [name, i])) as Record<string, number>;

/** Turns (direction, pole) pairs into a rotation from the bind pose. */
const frame = (d: Vec3, pole: Vec3): Quat => {
  const y = normalize(d);
  const x = normalize(cross(y, pole));
  return qBasis(x, y, cross(x, y));
};

/** Lays a two-bone limb along given points, its middle joint bent towards `side`. */
export const limb = (pose: Pose, upper: number, lower: number, end: number, middle: Vec3, tip: Vec3, side: Vec3, bindPole: Vec3) => {
  const { bind: BIND } = pose.skeleton;
  const bind = (from: number, next: number) => qConj(frame(sub(BIND[next]!, BIND[from]!), bindPole));
  pose.rotation[upper] = qMul(frame(sub(middle, pose.position[upper]!), side), bind(upper, lower));
  pose.follow(lower);
  pose.rotation[lower] = qMul(frame(sub(tip, pose.position[lower]!), side), bind(lower, end));
  pose.follow(end);
};

/** Bends a two-bone limb so that its end reaches `target`, with the middle joint pushed towards `pole`. */
export const reach = (pose: Pose, upper: number, lower: number, end: number, target: Vec3, pole: Vec3, bindPole: Vec3) => {
  const { offset: OFFSET } = pose.skeleton;
  const root = pose.position[upper]!;
  const a = length(OFFSET[lower]!);
  const b = length(OFFSET[end]!);
  let to = sub(target, root);
  // Keep at least 34 degrees between the folded bones. A wrist brought
  // closer to the shoulder would fold through the biceps and invert the
  // bend frame when the forearm passes perpendicular to the reach axis.
  const d = clamp(length(to), Math.max(Math.abs(a - b) + 0.02, (a + b) * 0.3), (a + b) * 0.995);
  to = normalize(to);
  const cos = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const side = normalize(mad(pole, to, -dot(pole, to)));
  const middle = add(root, add(scale(to, cos * a), scale(side, Math.sqrt(1 - cos * cos) * a)));
  limb(pose, upper, lower, end, middle, mad(root, to, d), side, bindPole);
};

const FINGERS = ["index", "middle", "ring", "little"];
const X: Vec3 = [1, 0, 0];
const Y: Vec3 = [0, 1, 0];
const Z: Vec3 = [0, 0, 1];
const deg = Math.PI / 180;

export const standOnBoard = (pose: Pose, s: Stance) => {
  const { offset, height: H } = pose.skeleton;
  const nose = qRotate(s.boardRotation, Z);
  const deck = qRotate(s.boardRotation, Y);
  const left = qRotate(s.boardRotation, X);
  const open = scale(left, s.side);
  const grab = s.grab ?? 0;
  const action = motionOffsets(s.motion);
  const trick = clamp(s.motion?.trick ?? 0, -1, 1);
  const kick = clamp(s.motion?.kick ?? 0, 0, 1);
  const scoop = s.motion?.release ? boardReleases[s.motion.release].scoop : 0;
  // Resolve hip motion as leg flexion so the pelvis and knees move together.
  const style = pose.style;
  const c = clamp(clamp(lerp(style.compression, 1, s.crouch), 0, 1) + grab * 0.48 - action.rise / 0.345, 0, 1.22);
  const breath = Math.sin(s.time * 2.1) * 0.006 + Math.sin(s.time * 5.3) * 0.004;
  const up = normalize(s.up);

  // Hips: over the feet, sat back as the knees fold, and pushed into the turn.
  const tuck = grab * smoothstep(0.65, 1.15, c);
  const height = (lerp(0.845, 0.5, c) - tuck * 0.056) * H + breath;
  const centre = add(s.board, add(scale(nose, -0.035), scale(deck, 0.01)));
  const into = s.lean * s.side * style.turn;
  let hips = add(centre, add(scale(up, height), add(scale(open, -0.03 - 0.12 * c + into * 0.11), scale(nose, -0.02 + 0.05 * c + action.shift * H))));
  const heading = normalize(add(scale(open, Math.cos(32 * deg)), scale(nose, Math.sin(32 * deg))));
  const x0 = normalize(cross(up, heading));
  const base = qBasis(x0, up, cross(x0, up));
  const turned = (yaw: number, pitch: number, roll: number) =>
    qMul(base, qMul(qAxis(Y, -s.side * yaw * deg), qMul(qAxis(X, pitch * deg), qAxis(Z, roll * deg))));
  const wind = into * 10 + action.turn * 0.55;
  pose.rotation[J.hips!] = turned(wind * 0.4, 8 + c * 22 + into * 4, 0);
  const front = s.side > 0 ? "R" : "L";
  const plant = (S: "L" | "R") => {
    const lead = S === front;
    const along = lead ? 0.25 : -0.4;
    const aim = normalize(add(scale(open, Math.cos((lead ? 38 : -6) * deg)), scale(nose, Math.sin((lead ? 38 : -6) * deg))));
    const lift = (z: number) => 0.125 * Math.max(0, z / 0.93) ** 2.6 + 0.052 * Math.max(0, -z / 0.93) ** 2.4;
    // Sweep the tail away, then lift the trailing foot while the nose passes
    // underneath. The lead foot comes down first to stop the rotation.
    const sweep = smoothstep(0, 0.2, kick) * smoothstep(0.68, 0.2, kick) * scoop;
    const kneeLift = Math.abs(scoop) * smoothstep(0.08, 0.34, kick) * smoothstep(lead ? 0.78 : 0.94, 0.54, kick);
    const foot = add(s.board, add(scale(nose, along), add(
      scale(deck, 0.081 * H + lift(along) + kneeLift * (lead ? 0.035 : 0.09)),
      scale(open, -0.045 + sweep * (lead ? 0.045 : -0.095)),
    )));
    return { lead, foot, aim };
  };
  const feet = { L: plant("L"), R: plant("R") };
  // On a steep wall the balance axis and deck normal can diverge.
  // Move the pelvis inside both reach spheres before solving the knees.
  for (let i = 0; i < 2; i++) {
    for (const side of ["L", "R"] as const) {
      const hip = add(hips, qRotate(pose.rotation[J.hips!]!, offset[J[`thigh${side}`]!]!));
      const delta = sub(feet[side].foot, hip);
      const span = length(offset[J[`shin${side}`]!]!) + length(offset[J[`foot${side}`]!]!);
      const distance = length(delta);
      const limit = span * (.968 - .104*c);
      if (distance > limit) hips = mad(hips, delta, 1 - limit / distance);
    }
  }
  pose.position[J.hips!] = hips;
  pose.set(J.spine!, turned(6 + wind, 13 + c * 30 + into * 6 + 14 * tuck, s.side * action.tilt * 0.5));
  pose.set(J.chest!, turned(16 + wind * 1.8, 16 + c * 34 + into * 8 + 19 * tuck, s.side * action.tilt));

  // The head leads: it turns to the target before the shoulders do, and stays level.
  pose.set(J.neck!, turned(30 + wind * 2, 10 + c * 16 + 12 * tuck, s.side * action.tilt * 0.7));
  const face = normalize(sub(s.look, pose.position[J.neck!]!));
  const level = normalize(add(scale(up, 0.55), scale(Y, 0.45)));
  const chestForward = qRotate(pose.rotation[J.chest!]!, Z);
  const spot = smoothstep(0, 0.27, kick) * smoothstep(1, 0.67, kick);
  const gaze = normalize(mad(mix3(chestForward, face, 0.86), up, -0.68 * spot));
  const hx = normalize(cross(level, gaze));
  pose.set(J.head!, qBasis(hx, cross(gaze, hx), gaze));

  // Legs.
  for (const S of ["L", "R"] as const) {
    const { lead, foot, aim } = feet[S];
    pose.follow(J[`thigh${S}`]!);
    const knee = normalize(add(add(scale(heading, 0.75), scale(aim, 0.5)), scale(nose, lead ? 0.18 : 0.22 + 0.36 * c)));
    reach(pose, J[`thigh${S}`]!, J[`shin${S}`]!, J[`foot${S}`]!, foot, knee, Z);
    const ankle = J[`foot${S}`]!;
    pose.position[ankle] = foot;
    const flat = qBasis(normalize(cross(deck, aim)), deck, aim);
    const flick = lead ? action.flick : action.scoop;
    pose.rotation[ankle] = flick ? qMul(flat, qAxis(Z, -s.side * flick * deg)) : flat;
    pose.bend(J[`toes${S}`]!, qAxis(X, -4 * deg));
  }

  // Balance from the shoulders. Keep the arms on their own sides of the
  // ribcage even when the shoulders turn further down the line than the hips.
  const across = qRotate(pose.rotation[J.chest!]!, X);
  const forward = normalize(cross(across, up));
  for (const S of ["L", "R"] as const) {
    const m = S === "L" ? 1 : -1;
    const lead = S === front;
    const out = scale(across, m);
    const upper = J[`upperArm${S}`]!;
    const lower = J[`foreArm${S}`]!;
    const hand = J[`hand${S}`]!;
    const span = length(offset[lower]!) + length(offset[hand]!);
    const sweep = Math.sin(s.time * 2.4 + m) * 0.026;
    const balance = lead ? into : -into;
    // The shoulder blade rotates up with a raised arm and glides around
    // the ribs for a grab. This keeps the shoulder out of the ear at rest.
    const lift = lead ? action.frontUp : action.backUp;
    const hold = lead ? Math.max(trick, 0) : Math.max(grab * (1 - Math.max(trick, 0)), -trick);
    const shrug = -8 + 6 * balance + 3 * Math.abs(into) + 35 * lift - 4 * hold;
    const swing = (lead ? -11 : 4) - 6 * balance - 14 * hold;
    pose.bend(J[`clavicle${S}`]!, qMul(qAxis(Y, m * swing * deg), qAxis(Z, m * shrug * deg)));
    pose.follow(upper);
    const shoulder = pose.position[upper]!;
    const down = (lead ? 0.62 : 0.79) - 0.42 * balance - 0.14 * c + sweep;
    const direction = lead
      ? add(scale(out, style.reach * (0.39 + 0.14 * into)), add(scale(forward, 0.72), scale(up, -down)))
      : add(scale(out, style.reach * (0.76 + 0.16 * Math.abs(into))), add(scale(forward, 0.08 + 0.18 * c), scale(up, -down)));
    const extension = (lead ? 0.87 : 0.89) - 0.05 * c + 0.045 * Math.abs(into);
    let reachOut = scale(normalize(direction), span * extension);
    reachOut = mad(reachOut, up, H * lift);
    reachOut = mad(reachOut, nose, H * (lead ? action.frontAlong : action.backAlong));
    // The water draws the hand back along the face. As the rider leans closer
    // the elbow bends and the hand can sweep further behind the shoulder.
    const water = !lead && s.trail?.(shoulder);
    let skim = 0;
    let fingers = direction;
    let drop = 0;
    if (water) {
      const { normal, drift } = water;
      const gap = length(sub(shoulder, water.position));
      const away = -dot(normal, out);
      skim = smoothstep(0.81 * H, 0.66 * H, gap) * smoothstep(0.16, 0.5, away);
      const stream = normalize(mad(drift, normal, -dot(drift, normal)));
      const deep = smoothstep(0.61 * H, 0.38 * H, gap);
      drop = gap - (0.105 - 0.022 * deep) * H;
      const drag = (0.10 + 0.27 * deep) * H;
      reachOut = mix3(reachOut, mad(scale(normal, -drop), stream, drag), skim);
      fingers = mad(scale(normal, -1), stream, 0.48 + 0.46 * deep);
    }
    // In a nose reach the front hand takes over and the rear arm counterbalances.
    if (s.arms) reachOut = s.arms.follow(S, reachOut);
    if (hold) {
      const along = lead ? 0.61 : -0.025 + 0.52 * Math.min(0, trick);
      const rail = add(s.board, add(scale(open, lead ? -0.16 : 0.20), add(scale(nose, along), scale(deck, 0.155))));
      reachOut = mix3(reachOut, sub(rail, shoulder), hold);
    }
    // Keep the spring lag along the surface, but match its normal motion so
    // the wrist stays clear even when the board banks quickly underneath it.
    if (water && skim > 0) {
      const n = water.normal;
      reachOut = mad(reachOut, n, (-drop - dot(n, reachOut)) * skim);
    }
    // Keep a soft bend and send the elbow back and out, away from the ribs.
    const relaxed = add(scale(out, lead ? 0.32 : 0.41), add(scale(forward, -1), scale(up, lead ? -0.7 : -0.42)));
    const pole = water ? mad(relaxed, water.normal, 0.85 * skim) : relaxed;
    const target = mad(shoulder, normalize(reachOut), clamp(length(reachOut), span * 0.58, span * 0.977));
    reach(pose, upper, lower, hand, target, pole, [-0.1 * m, 0, -1]);
    // Rotate around the forearm, with only a slight bend at the wrist.
    const twist = qAxis(offset[hand]!, m * ((lead ? 37 : 42) + 8 * balance - hold * 25) * deg);
    pose.rotation[lower] = qMul(pose.rotation[lower]!, twist);
    pose.bend(hand, qAxis(Z, -m * (5 + 4 * c) * deg));
    if (skim > 0) {
      // Let the palm give with the flow without folding the wrist backwards.
      const palm = pose.rotation[hand]!;
      const turn = qBetween(qRotate(palm, offset[hand]!), fingers);
      const angle = 2 * Math.acos(clamp(turn[3], 0, 1));
      pose.rotation[hand] = qSlerp(palm, qMul(turn, palm), skim * Math.min(1, 42 * deg / (angle || 1)));
    }
    FINGERS.forEach((finger, i) => {
      const curl = lerp((lead ? 8 : 12) + hold * 30 + i * 3 + Math.sin(s.time * 1.7 + i) * 2, 3 + i, skim);
      const spread = (1.4 - i) * (lead ? 2 : 2.5);
      pose.bend(J[`${finger}1${S}`]!, qMul(qAxis(X, -spread * deg), qAxis(Z, -m * curl * deg)));
      pose.bend(J[`${finger}2${S}`]!, qAxis(Z, -m * (curl + 8) * deg));
    });
    pose.bend(J[`thumb1${S}`]!, qAxis(X, -8 * deg));
    pose.bend(J[`thumb2${S}`]!, qAxis(X, 6 * deg));
  }
};

/** Three springy links for the ponytail. */
export class Tail {
  #points: Vec3[] = [];
  #velocity: Vec3[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  #joints = [J.tail1!, J.tail2!, J.tail3!];

  /** `air` is the wind the rider feels, in the pose's own space. */
  update(pose: Pose, air: Vec3, dt: number) {
    const { offset: OFFSET } = pose.skeleton;
    const boneLength = (joint: string) => length(OFFSET[J[joint]!]!);
    for (const j of this.#joints) pose.bend(j, [0, 0, 0, 1]);
    const lengths = [boneLength("tail2"), boneLength("tail3"), 0.12];
    let from = pose.position[J.tail1!]!;
    const head = pose.rotation[J.head!]!;
    this.#joints.forEach((joint, i) => {
      const next = this.#joints[i + 1];
      const rest = next ? OFFSET[next]! : ([0, -0.115, -0.03] as Vec3);
      const home = add(from, qRotate(head, rest));
      const p = (this.#points[i] ??= home);
      const v = this.#velocity[i]!;
      const pull = scale(sub(home, p), 60 / (1 + i));
      const push = add(scale(sub(air, v), 1.7), [0, -9.8, 0]);
      const speed = scale(add(v, scale(add(pull, push), dt)), Math.exp(-3.4 * dt));
      let moved = add(p, scale(speed, dt));
      const d = normalize(sub(moved, from));
      moved = mad(from, d, lengths[i]!);
      this.#velocity[i] = scale(sub(moved, p), 1 / dt);
      this.#points[i] = moved;
      const a = normalize(qRotate(head, rest));
      const axis = cross(a, d);
      const angle = Math.atan2(length(axis), dot(a, d));
      pose.rotation[joint] = angle > 1e-4 ? qMul(qAxis(axis, angle), head) : head;
      if (next) pose.follow(next);
      from = moved;
    });
  }
  /** Moves the hair with the rider when the world's origin shifts. */
  shift(by: Vec3) {
    this.#points = this.#points.map((p) => add(p, by));
  }
}

/** Prone paddle stroke in deck space. The hands alternate between a high,
 * bent-elbow recovery and a pull beside the rails. */
export const paddleOnBoard = (pose: Pose, board: Vec3, rotation: Quat, stroke: number, effort: number, brace = 0) => {
  const h = pose.skeleton.height;
  const local = (x: number, y: number, z: number) => add(board, qRotate(rotation, [x * h, y * h, z * h]));
  const pitch = (degrees: number) => qMul(rotation, qAxis(X, degrees * deg));
  pose.position[J.hips!] = local(0, 0.113, -0.115);
  pose.rotation[J.hips!] = pitch(89);
  // Rotate around the long axis of the torso. Roll the pulling shoulder
  // into the water while its partner clears the surface on recovery.
  // Compact paddlers keep a higher elbow. Wider strokes sweep further
  // over the water. Both converge on the same hand plant at takeoff.
  const sweep = (pose.style.reach - 1) * effort;
  const roll = effort * Math.sin(stroke);
  pose.set(J.spine!, qMul(pitch(85), qAxis(Y, -0.065 * roll)));
  pose.set(J.chest!, qMul(pitch(71 + 16 * pose.style.compression * effort), qAxis(Y, -0.18 * roll)));
  pose.set(J.neck!, pitch(44));
  pose.set(J.head!, pitch(17));
  for (const S of ["L", "R"] as const) {
    const m = S === "L" ? 1 : -1;
    const phase = stroke + (m < 0 ? Math.PI : 0);
    pose.set(J[`thigh${S}`]!, pitch(85));
    pose.set(J[`shin${S}`]!, pitch(102 + 5 * effort * Math.cos(phase)));
    pose.set(J[`foot${S}`]!, pitch(158));
    pose.set(J[`toes${S}`]!, pitch(163));
    const pull = Math.sin(phase);
    const along = Math.cos(phase);
    const recovery = Math.max(0, -pull);
    const extend = 0.22 * along + 0.09 * recovery;
    pose.bend(J[`clavicle${S}`]!, qMul(qAxis(Y, -m * 0.12 * effort * pull), qAxis(Z, m * effort * extend)));
    const upper = J[`upperArm${S}`]!;
    const lower = J[`foreArm${S}`]!;
    const wrist = J[`hand${S}`]!;
    pose.follow(upper);
    // The catch reaches ahead. The palm draws in close for the pull,
    // then skims wide with the elbow above the hand on the way forward.
    const strokeHand = local(m * (0.345 + 0.05 * sweep + (0.092 + 0.34 * sweep) * recovery ** 2),
      0.092 - 0.266 * pull - (0.091 + 0.105 * sweep) * recovery ** 2, 0.371 + 0.426 * along);
    const rest = local(m * 0.17, 0.081, 0.743);
    const plant = local(m * 0.195, 0.06, 0.24);
    // During a pop-up effort already fades with brace. Let this stroke
    // end directly at the rail, without passing through the resting pose.
    const hand = mad(mix3(rest, plant, brace), sub(strokeHand, rest), Math.min(effort, 1 - brace));
    const elbow = qRotate(rotation, [m * (0.63 + 0.27 * effort), 0.48 + effort * (0.18 + 0.7 * recovery), -0.79 + 0.48 * effort]);
    reach(pose, upper, lower, wrist, hand, elbow, [-0.1 * m, 0, -1]);
    pose.bend(wrist, qAxis(Z, -m * 0.1));
    if (brace > 0) {
      // Flatten the palm along the rail, with the thumb towards the stringer.
      const bind = frame(pose.skeleton.offset[wrist]!, Z);
      const flat = frame([-0.14 * m, -0.29, 1], [-m, 0, 0]);
      const palm = qMul(rotation, qMul(flat, qConj(bind)));
      pose.rotation[wrist] = qSlerp(pose.rotation[wrist]!, palm, smoothstep(0.45, 1, brace));
    }
    for (const finger of [...FINGERS, "thumb"]) {
      pose.bend(J[`${finger}1${S}`]!, qAxis(Z, -m * 0.09));
      pose.bend(J[`${finger}2${S}`]!, qAxis(Z, -m * 0.12));
    }
  }
  for (const id of [J.tail1!, J.tail2!, J.tail3!]) pose.bend(id, [0, 0, 0, 1]);
};

/** Rise from the last stroke into the live riding stance. Both poses use
 * the same deck frame. Hands support the torso until the feet come under it. */
export const popUp = (pose: Pose, prone: Pose, rotation: Quat, progress: number) => {
  if (progress >= 1) return;
  const deck = qRotate(rotation, Y);
  const nose = qRotate(rotation, Z);
  const across = qRotate(rotation, X);
  const hips = smoothstep(0.3, 0.94, progress);
  const press = smoothstep(0.18, 0.68, progress);
  const free = smoothstep(0.46, 0.86, progress);
  const feet = [pose.position[J.footL!]!, pose.position[J.footR!]!];
  const ankles = [pose.rotation[J.footL!]!, pose.rotation[J.footR!]!];
  const root = mix3(prone.position[0]!, pose.position[0]!, hips);
  // Move the weight over the hands first, then settle onto bent knees.
  const drive = press * (1 - hips);
  pose.position[0] = mad(mad(root, nose, 0.12 * drive), deck, 0.13 * drive);
  for (let i = 0; i < pose.rotation.length; i++) {
    const chest = i === J.spine || i === J.chest || i === J.neck || i === J.head;
    const t = chest ? press * 0.48 + hips * 0.52 : hips;
    pose.rotation[i] = qSlerp(prone.rotation[i]!, pose.rotation[i]!, t);
    pose.follow(i);
  }

  // Fade the contact constraints at either end to match the exact stroke
  // and stance, including any twist of the wrists and ankles.
  const pin = (upper: number, lower: number, tip: number, target: Vec3, pole: Vec3, bind: Vec3, amount: number) => {
    if (amount <= 0) return;
    const a = pose.rotation[upper]!, b = pose.rotation[lower]!;
    reach(pose, upper, lower, tip, target, pole, bind);
    pose.rotation[upper] = qSlerp(a, pose.rotation[upper]!, amount);
    pose.rotation[lower] = qSlerp(b, pose.rotation[lower]!, amount);
    pose.follow(lower);
    pose.follow(tip);
  };
  for (const [i, s] of ["L", "R"].entries()) {
    const m = i === 0 ? 1 : -1;
    const arm = J[`upperArm${s}`]!, elbow = J[`foreArm${s}`]!, hand = J[`hand${s}`]!;
    const back = qRotate(rotation, [m * 0.63, 0.48, -0.79]);
    pin(arm, elbow, hand, prone.position[hand]!, back, [-0.1 * m, 0, -1], smoothstep(0.14, 0.24, progress) * (1 - free));
    pose.rotation[hand] = qSlerp(prone.rotation[hand]!, pose.rotation[hand]!, free);
    for (const finger of [...FINGERS, "thumb"]) {
      pose.follow(J[`${finger}1${s}`]!);
      pose.follow(J[`${finger}2${s}`]!);
    }

    const foot = J[`foot${s}`]!;
    const plant = i === 0 ? smoothstep(0.33, 0.63, progress) : smoothstep(0.36, 0.75, progress);
    const toe = mad(mix3(prone.position[foot]!, feet[i]!, plant), deck, Math.sin(plant * Math.PI) * 0.09);
    const pole = mad(across, nose, i === 0 ? 0.48 : 0.88);
    const bend = smoothstep(0.26, 0.38, progress) * (1 - smoothstep(0.79, 0.97, progress));
    pin(J[`thigh${s}`]!, J[`shin${s}`]!, foot, toe, pole, Z, bend);
    pose.rotation[foot] = qSlerp(prone.rotation[foot]!, ankles[i]!, plant);
    pose.bend(J[`toes${s}`]!, qAxis(X, lerp(5, -4, plant) * deg));
  }
};
