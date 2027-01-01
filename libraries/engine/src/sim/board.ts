/**
 * A surfboard and the weight on it.
 *
 * The board is a rigid body. Twelve patches of hull feel the water: each floats, planes, drags and grips along its rail,
 * and the fins hold the tail until they stall. The rider is a mass on springy legs. Everything the rider does reaches
 * the board through the feet: pressure to one side rolls it onto a rail, the rail bends its path, and a hard push off
 * the deck throws both into the air, where they turn as one body and spin faster when tucked.
 *
 * Units are metres, kilograms and seconds, in the wave's own frame. The board's axes: x left, y up, z nose.
 */
import { add, clamp, cross, dot, length, lerp, mad, mix3, normalize, qBasis, qConj, qMul, qNormalize, qRotate, scale, smoothstep, sub, type Quat, type Vec3 } from "../math.ts";
import { surfacePoint, type Breaker, type SurfacePoint } from "../surface/breaker.ts";

export type BoardInput = {
  /** Turn rate asked for, radians per second. Positive turns towards the board's left. */
  turn: number;
  /** Water drag against normal: below 1 trims for speed, above 1 stalls. */
  drag: number;
  /** 0 stands tall, 1 is folded right down. Straightening quickly from low is what makes a jump. */
  crouch: number;
  /** In the air: spin and flip asked for, -1 to 1. Positive spins left and flips backwards. */
  spin: number;
  flip: number;
  /** In the air: pulls knees and board in, which speeds up any rotation. */
  tuck: boolean;
};

export type BoardEvent =
  | { type: "takeoff"; speed: number }
  | { type: "land"; air: number; height: number; /** Degrees turned, positive left and backwards. */ spin: number; flip: number; /** 0 scrappy, 1 perfect. */ quality: number }
  | { type: "fall"; cause: "landing" | "lip" | "balance" | "nose" };

/** The longest step the board can take. */
export const STEP = 1 / 240;
const GRAVITY = 9.81;
const BOARD = 9;
const RIDER = 62;
const TOTAL = BOARD + RIDER;
/** Resistance to pitching, turning and rolling, kg m². The first is on the water, where the rider's joints absorb rotation. */
const INERTIA: Vec3 = [4.2, 4.4, 1.5];
/** The rider and board as one body, stretched out and tucked. */
const OPEN: Vec3 = [15, 5.2, 14];
const TUCKED: Vec3 = [7.2, 3.1, 6.8];
export const TALL = 0.98;
export const LOW = 0.5;
/** Radius of the turn a fully banked rail carves, metres. */
const RAIL = 2.5;
/** Hardest sideways push a rider can stand through in a turn, m/s². */
const G_MAX = 27;
/** Lift of a planing patch, and the nose-up angle the rider keeps. */
const LIFT = 30;
const TRIM = 0.02;
/** Hardest landing legs can take, m/s straight into the water. */
const HARD = 12;
const FIN: Vec3 = [0, -0.09, -0.7];

/** Height of the bottom above the board's middle. The visible mesh follows the same curve. */
export const rocker = (z: number) => 0.125 * Math.max(0, z / 0.93) ** 2.6 + 0.052 * Math.max(0, -z / 0.93) ** 2.4;
const PATCHES = [0.78, 0.5, 0.22, -0.08, -0.38, -0.68].flatMap((z) => {
  const slope = (rocker(z + 0.05) - rocker(z - 0.05)) / 0.1;
  const l = Math.hypot(1, slope);
  const half = 0.255 * (1 - Math.abs(z / 0.98) ** 2.6);
  return [1, -1].map((side) => ({ at: [side * half * 0.45, rocker(z) - 0.03, z] as Vec3, up: [0, 1 / l, -slope / l] as Vec3 }));
});
/** Where along the board the shape of the water is measured. */
const STATIONS = [0.72, 0, -0.66];

export class Board {
  readonly wave: Breaker;
  position: Vec3;
  velocity: Vec3;
  rotation: Quat;
  /** Radians per second about the board's own axes. */
  spin: Vec3 = [0, 0, 0];
  /** The rider's centre of mass. */
  readonly rider: { position: Vec3; velocity: Vec3 };
  /** The water under the middle of the board. */
  readonly contact: SurfacePoint;
  /** Height above the water, metres. */
  height = 0;
  /** Speed through the water. */
  speed = 0;
  /** Speed into the surface at the most recent touchdown, m/s. */
  impact = 0;
  /** Sideways slip through the water, m/s. Positive is towards the board's left. */
  slip = 0;
  /** Share of the hull in the water, and of the fins that have let go. */
  wet = 1;
  stall = 0;
  airborne = false;
  /** Seconds since the last takeoff, while airborne. */
  air = 0;
  /** False once the rider has come off. */
  manned = true;
  /** What the rider feels: weight plus every push, m/s². Points up through a balanced body. */
  felt: Vec3 = [0, GRAVITY, 0];
  /** Force through the legs, in rider weights. */
  load = 1;
  events: BoardEvent[] = [];
  #stations: SurfacePoint[];
  #head = surfacePoint();
  #leg = 0.85;
  #flight = { spin: 0, heading: 0, flip: 0, from: 0, top: 0, nose: [0, 0, 1] as Vec3 };
  #tuck = 0;
  /** How far into a flip the body is, 0 to 1. */
  #flipping = 0;
  #strain = 0;
  #look = 0;
  #clear = 0;
  /** Thrown up off the lip, so that nothing counts as a landing until it comes down. */
  #thrown = false;
  /** Push from the water, straight up from the surface, as the rider has got used to it. */
  #firm = GRAVITY;

  constructor(wave: Breaker, phase: number, u: number) {
    this.wave = wave;
    const { peel, phaseLength } = wave.options;
    this.contact = surfacePoint();
    wave.evaluate(wave.front - phase * phaseLength, u, this.contact);
    const { position, normal, flow } = this.contact;
    this.position = mad(position, normal, 0.03);
    this.velocity = [peel, 0, 0];
    const nose = normalize(sub(this.velocity, flow));
    this.rotation = qBasis(normalize(cross(normal, nose)), normal, nose);
    this.rider = { position: mad(this.position, normalize(add(normal, [0, 1, 0])), 0.85), velocity: [...this.velocity] };
    this.#stations = STATIONS.map(() => ({ ...surfacePoint(), u }));
  }

  get left() { return qRotate(this.rotation, [1, 0, 0]); }
  get deck() { return qRotate(this.rotation, [0, 1, 0]); }
  get nose() { return qRotate(this.rotation, [0, 0, 1]); }
  /** Turning in the wave's frame, radians per second. */
  get tumble() { return this.#toWorld(this.spin); }
  get afloat() { return !this.airborne; }
  /** Turn rate about the deck. */
  get turning() { return this.spin[1]; }
  /** From the deck to the rider's middle. */
  get leg() { return this.#leg; }

  /** Takes the rider off the board. */
  fall(cause: Extract<BoardEvent, { type: "fall" }>["cause"]) {
    if (!this.manned) return;
    this.manned = false;
    this.events.push({ type: "fall", cause });
  }

  /** Leaves the water now, flying at `velocity`. */
  launch(velocity: Vec3) {
    if (!this.airborne) this.#takeoff();
    this.#clear = 0.3;
    this.#thrown = true;
    this.velocity = [...velocity];
    this.rider.velocity = [...velocity];
  }

  /** Moves on by `dt`, at most `STEP`. Call after `wave.setTime`. */
  step(dt: number, input: BoardInput) {
    const q = this.rotation;
    const X = qRotate(q, [1, 0, 0]);
    const Y = qRotate(q, [0, 1, 0]);
    const Z = qRotate(q, [0, 0, 1]);

    this.#feel(Z);
    const mid = this.#stations[1]!;
    Object.assign(this.contact, mid, { position: [...mid.position], flow: [...mid.flow] });
    const n = mid.normal;

    // Depth of each patch, from the water at the two nearest stations.
    let wetness = 0;
    let deepest = -Infinity;
    const patches = PATCHES.map(({ at, up }) => {
      const r = add(add(scale(X, at[0]), scale(Y, at[1])), scale(Z, at[2]));
      const p = add(this.position, r);
      const [a, b, t] = at[2] > 0 ? [mid, this.#stations[0]!, clamp(at[2] / 0.72, 0, 1)] : [mid, this.#stations[2]!, clamp(at[2] / -0.66, 0, 1)];
      const da = -dot(sub(p, a.position), a.normal);
      const db = -dot(sub(p, b.position), b.normal);
      const depth = lerp(da, db, t);
      const flow = mix3(a.flow, b.flow, t);
      const wet = clamp(depth / 0.12, 0, 1);
      wetness += wet / PATCHES.length;
      deepest = Math.max(deepest, depth);
      return { r, depth, wet, flow, up: add(add(scale(X, up[0]), scale(Y, up[1])), scale(Z, up[2])) };
    });
    // Past an edge of the sheet, such as the crest, its plane says nothing: use the distance to the water itself.
    const away = length(sub(this.position, mid.position));
    this.height = this.airborne ? Math.max(0, away - 0.05) : Math.max(0, -deepest);

    // A jump off the lip clears the water it leaves before it can land again.
    if (this.airborne) {
      if (deepest > 0 && away < 0.4 && this.air > this.#clear && !(this.#thrown && this.velocity[1] > 0)) this.#land();
    } else if (deepest < -0.1) this.#takeoff();
    if (this.airborne) return this.#fly(input, dt);
    this.wet = wetness;

    // Water on the hull.
    const before = this.#mean();
    let v = this.velocity;
    const initialSpin = this.tumble;
    let w = initialSpin;
    const push = (r: Vec3, dir: Vec3, impulse: number) => {
      v = mad(v, dir, impulse / BOARD);
      const local = this.#toLocal(cross(r, dir));
      w = add(w, this.#toWorld([(local[0] * impulse) / INERTIA[0], (local[1] * impulse) / INERTIA[1], (local[2] * impulse) / INERTIA[2]]));
    };
    /** How much an impulse at `r` along `dir` changes the speed there. */
    const give = (r: Vec3, dir: Vec3) => {
      const l = this.#toLocal(cross(r, dir));
      return 1 / BOARD + l[0] ** 2 / INERTIA[0] + l[1] ** 2 / INERTIA[1] + l[2] ** 2 / INERTIA[2];
    };
    /** Slows motion along `dir` as a drag of `c` kg/s would, without ever overshooting. */
    const resist = (r: Vec3, dir: Vec3, speed: number, c: number) => {
      const g = give(r, dir);
      push(r, dir, (-speed * (1 - Math.exp(-c * g * dt))) / g);
    };
    // A banked rail is a curve, and the board follows it: only motion off that curve is slip.
    const bank = clamp(-dot(X, n), -1, 1);
    const run = dot(sub(v, mid.flow), Z);
    const curve = (run * bank) / RAIL;
    let slip = 0;
    for (const { r, depth, wet, flow, up } of patches) {
      if (depth <= 0) continue;
      // A planing hull rolls more easily than it heaves.
      const turning = add(add(w, scale(Z, -0.72 * dot(w, Z))), scale(Y, -curve));
      const rel = sub(add(v, cross(turning, r)), flow);
      const fast = length(rel);
      const into = dot(rel, up);
      resist(r, up, into, (into < 0 ? LIFT : LIFT * 0.6) * fast * wet);
      push(r, up, Math.min(depth, 0.3) * 1100 * dt);
      const across = dot(rel, X);
      const angle = Math.abs(across) / (fast + 0.5);
      // The rider's feet take up the roll that sideways grip would cause.
      resist(mad(r, Y, -dot(r, Y)), X, across, fast * wet * (70 + 400 * Math.min(depth, 0.16)) * (1 - 0.7 * smoothstep(0.3, 0.6, angle)));
      const along = dot(rel, Z);
      // A buried rail displaces more water. The cost follows actual bank and slip,
      // including the part of a carve after the player has released the controls.
      const drag = input.drag + 1.45 * Math.abs(bank) + 3 * angle ** 2;
      resist(r, Z, along, 0.125 * Math.abs(along) * wet * drag * (along < 0 ? 5 : 1));
      slip += (across * wet) / PATCHES.length;
    }
    this.slip = wetness > 0.01 ? slip / wetness : 0;
    this.speed = length(sub(this.velocity, mid.flow));
    const fin = add(add(scale(X, FIN[0]), scale(Y, FIN[1])), scale(Z, FIN[2]));
    const finDepth = -dot(sub(add(this.position, fin), this.#stations[2]!.position), this.#stations[2]!.normal);
    if (finDepth > 0) {
      // Measure incoming flow before the hull impulses have already arrested the skid.
      const water = this.#stations[2]!.flow;
      const incoming = sub(add(this.velocity, cross(mad(initialSpin, Y, -curve), fin)), water);
      const attack = Math.abs(dot(incoming, X)) / (length(incoming) + 0.5);
      const rel = sub(add(v, cross(mad(w, Y, -curve), fin)), water);
      const across = dot(rel, X);
      const fast = length(rel);
      // The fin sheds its grip quickly in a skid, then takes a little water travel to reattach.
      const separated = smoothstep(0.18, 0.46, attack);
      const travel = fast * dt;
      this.stall += (separated - this.stall) * (1 - Math.exp(-travel / (separated > this.stall ? 0.16 : 0.95)));
      const immersed = clamp(finDepth / 0.09, 0, 1);
      resist(mad(fin, Y, -FIN[1]), X, across, 135 * fast * immersed * (1 - 0.86 * this.stall));
      // Drag from the broad side of the fin scrubs speed even after lateral grip breaks away.
      resist(fin, Z, dot(rel, Z), 7 * fast * immersed * attack ** 2);
    } else this.stall = 0;
    const yaw = dot(w, Y);
    w = mad(w, Y, (curve - yaw) * (1 - Math.exp(-dt * 13 * smoothstep(0, 0.12, wetness))));

    if (this.manned) {
      const fast = Math.max(4, Math.abs(run));
      const c = this.rider;
      const r = sub(c.position, this.position);
      const h = length(r);
      const e = scale(r, 1 / h);
      this.#leg = h;
      const moving = sub(sub(c.velocity, v), cross(scale(X, dot(w, X)), r));
      this.#firm += (clamp(dot(this.felt, n), 8, 32) - this.#firm) * (1 - Math.exp(-dt * 4));
      // A turn starts with the body: it leans inside first, and the rail goes over only as far as that lean can hold.
      const side = normalize(cross(n, Z));
      const pull = GRAVITY * side[1];
      const held = (dot(e, side) / Math.max(0.35, dot(e, n))) * this.#firm - pull;
      const asked = clamp(input.turn * fast, -G_MAX, G_MAX);
      const carve = clamp(asked, held - 9, held + 9);
      // Balance: the body lines up with everything it is about to feel, using ankles, hips and arms.
      const ahead = clamp(dot(this.felt, Z), -5, 5) * 0.6;
      const balance = normalize(add(scale(n, this.#firm * 1.15), add(scale(side, 0.55 * (asked + pull) + 0.45 * clamp(dot(this.felt, side), -G_MAX, G_MAX)), scale(Z, ahead))));
      const target = scale(balance, lerp(TALL, LOW, clamp(input.crouch, -1, 1)));
      const gap = sub(target, r);
      // Legs carry weight off the water: a springy push that can barely pull.
      const spring = RIDER * clamp(dot(gap, n) * 80 - dot(moving, n) * 16 + this.#firm + 500 * Math.max(0, 0.4 - dot(r, n)), -12, 85);
      // Hips, arms and ankles move the body over the board.
      let sway = add(scale(gap, 60), scale(moving, -14));
      sway = mad(add(sway, scale(side, asked * 0.5)), n, -dot(sway, n));
      const most = 46;
      const s = length(sway);
      if (s > most) sway = scale(sway, most / s);
      const force = add(scale(n, spring), scale(sway, RIDER));
      const pressure = Math.max(0, dot(force, Y));
      this.load = pressure / (RIDER * GRAVITY);
      const lifted = mad(c.velocity, force, dt / RIDER);
      c.velocity = [lifted[0], lifted[1] - GRAVITY * dt, lifted[2]];
      c.position = mad(c.position, c.velocity, dt);
      v = mad(v, force, -dt / BOARD);

      // Feet: pressure towards one rail rolls the board, towards the tail lifts the nose, twisting hips turn it.
      const lean = Math.asin(clamp((carve * RAIL) / fast ** 2, -0.86, 0.86));
      const roll = Math.asin(bank);
      const wz = dot(w, Z);
      const wx = dot(w, X);
      const lever = 0.42 * pressure + 110;
      const rolling = clamp((roll - lean) * 1500 - wz * 95, -lever, lever);
      w = mad(w, Z, (rolling / INERTIA[2]) * dt);
      const pitch = Math.asin(clamp(dot(Z, n), -1, 1));
      const reach = 0.42 * pressure + 60;
      const pitching = clamp((pitch - TRIM - clamp((input.drag - 1) * 0.03, -0.03, 0.09)) * 900 - wx * 70, -reach, reach);
      w = mad(w, X, (pitching / INERTIA[0]) * dt);
      w = mad(w, Y, (clamp((carve / fast - dot(w, Y)) * 40, -85, 85) / INERTIA[1]) * dt);

      // Coming off: thrown too far from the feet, crushed, or caught by the lip.
      const off = length(sub(r, target)) / h;
      this.#strain = (this.#strain < 0 ? this.#strain + dt : Math.max(0, this.#strain + ((off > 0.95 || h > 1.35 || h < 0.2 ? 1 : 0) * 5 - 2) * dt));
      if (this.#strain > 0.55) this.fall("balance");
      if (this.#strain >= 0 && pitch < -0.62 && patches[0]!.depth > 0.12) this.fall("nose");
      this.#lip();
    } else this.load = 0;
    v = [v[0], v[1] - GRAVITY * dt, v[2]];

    this.velocity = v;
    this.position = mad(this.position, v, dt);
    this.#rotate(w, dt);
    const felt = scale(sub(this.#mean(), before), 1 / dt);
    this.felt = add(this.felt, scale(sub([felt[0], felt[1] + GRAVITY, felt[2]], this.felt), 1 - Math.exp(-dt * 11)));
  }

  /** Finds the water under the nose, middle and tail. */
  #feel(Z: Vec3) {
    const { wave } = this;
    const [nose, mid, tail] = this.#stations as [SurfacePoint, SurfacePoint, SurfacePoint];
    if (this.airborne && this.#look-- <= 0) {
      // In the air the closest water can be anywhere on the folded sheet: look again from several places.
      this.#look = 6;
      let best = Infinity;
      let u = mid.u;
      for (const from of [mid.u, 24, 40, 50, 62, 78]) {
        mid.u = from;
        wave.nearest(this.position, mid);
        const d = length(sub(this.position, mid.position));
        if (d < best - 0.02 && dot(sub(this.position, mid.position), mid.normal) > -0.35) [best, u] = [d, mid.u];
      }
      mid.u = u;
    }
    const before = mid.u;
    wave.nearest(this.position, mid);
    // Under a folding wave the closest water can be the lip overhead. Keep to the face the board is on.
    if (!this.airborne && Math.abs(mid.u - before) > 5) {
      mid.u = before;
      wave.evaluate(this.position[0], before, mid);
    }
    for (const [s, z] of [[nose, STATIONS[0]!], [tail, STATIONS[2]!]] as const) {
      if (Math.abs(s.u - mid.u) > 7) s.u = mid.u;
      wave.nearest(mad(this.position, Z, z), s);
      if (Math.abs(s.u - mid.u) > 7) Object.assign(s, mid, { position: [...mid.position], flow: [...mid.flow] });
    }
  }

  /** Velocity of the board and rider together. */
  #mean(): Vec3 {
    return this.manned ? mix3(this.velocity, this.rider.velocity, RIDER / TOTAL) : this.velocity;
  }

  #lip() {
    const { phase } = this.contact;
    if (phase < 0.1) return;
    const h = this.#head;
    const top = mad(this.rider.position, normalize(sub(this.rider.position, this.position)), 0.5 * (this.#leg / TALL));
    h.u = Math.max(h.u, this.contact.u + 8);
    this.wave.nearest(top, h);
    const gap = dot(sub(top, h.position), h.normal);
    if (gap < -0.22 && gap > -1.2 && h.u > this.contact.u + 7) this.fall("lip");
  }

  #takeoff() {
    this.airborne = true;
    this.wet = this.stall = this.slip = 0;
    this.air = this.#clear = 0;
    this.#thrown = false;
    const r = this.rider;
    if (this.manned) {
      const v = add(scale(this.velocity, BOARD / TOTAL), scale(r.velocity, RIDER / TOTAL));
      this.velocity = v;
      r.velocity = [...v];
    }
    this.#flight = { spin: 0, heading: 0, flip: 0, from: this.position[1], top: this.position[1], nose: this.nose };
    this.#tuck = this.#flipping = 0;
    this.events.push({ type: "takeoff", speed: this.velocity[1] });
  }

  /** Rider and board fly and turn as one body about their shared centre. */
  #fly(input: BoardInput, dt: number) {
    this.air += dt;
    this.load *= Math.exp(-dt * 10);
    this.speed = length(sub(this.velocity, this.contact.flow));
    const r = this.rider;
    const share = this.manned ? RIDER / TOTAL : 0;
    const centre = mix3(this.position, r.position, share);
    this.velocity = [this.velocity[0], this.velocity[1] - GRAVITY * dt, this.velocity[2]];
    const moved = mad(centre, this.velocity, dt);

    if (this.manned) {
      const tuck = this.#tuck + ((input.tuck ? 1 : 0) - this.#tuck) * (1 - Math.exp(-dt * 9));
      const size = (t: number, i: number) => lerp(OPEN[i]!, TUCKED[i]!, t);
      // The same angular momentum in a smaller body is a faster spin.
      this.spin = this.spin.map((s, i) => (s * size(this.#tuck, i)) / size(tuck, i)) as Vec3;
      this.#tuck = tuck;
      this.#steer(input, dt);
      this.#leg += (lerp(0.86, 0.52, tuck) - this.#leg) * (1 - Math.exp(-dt * 10));
    }
    const w = this.#toWorld(this.spin);
    this.#flight.spin += this.spin[1] * dt;
    this.#flight.flip -= this.spin[0] * dt;
    // The body rights itself faster than the board does, and stays over the feet when it goes round in a flip.
    const lean = normalize(sub(r.position, this.position));
    const over = normalize(add(this.deck, [0, 0.9 * (1 - this.#flipping), 0]));
    const upright = normalize(add(add(lean, cross(w, scale(lean, dt))), scale(sub(over, lean), 1 - Math.exp(-dt * 9))));
    const nose = this.nose;
    this.#rotate(w, dt);
    // Sum heading changes in the horizontal plane, including turns across ±π.
    // A banked rider's rotation about the deck alone misses part of a spin.
    const next = this.nose;
    this.#flight.heading += Math.atan2(nose[2] * next[0] - nose[0] * next[2], nose[0] * next[0] + nose[2] * next[2]);
    if (this.manned) {
      this.position = mad(moved, upright, -this.#leg * share);
      r.position = mad(this.position, upright, this.#leg);
      r.velocity = [...this.velocity];
    } else this.position = moved;
    this.#flight.top = Math.max(this.#flight.top, this.position[1]);
    this.felt = mix3(this.felt, scale(upright, 3), 1 - Math.exp(-dt * 6));
  }

  /**
   * Turning in the air. A spin goes round a level board, about the way up and not about a deck still tipped back from
   * the climb. A flip goes over the board's side. With no trick going on, the rider brings the board round to meet the water.
   */
  #steer(input: BoardInput, dt: number) {
    const s = this.contact;
    const spinning = Math.abs(input.spin) > 0.15;
    const flipping = Math.abs(input.flip) > 0.15;
    this.#flipping += ((flipping ? 1 : 0) - this.#flipping) * (1 - Math.exp(-dt * (flipping ? 14 : 5)));
    const near = smoothstep(2.4, 0.2, this.height) * smoothstep(2, -1, this.velocity[1]);
    // On the way up the nose still points at the sky a little. A spin leans into the way it turns.
    const n = normalize(add(add(scale(s.normal, 0.12 + 1.1 * near), [0, 1 - near, 0]), scale(this.left, spinning ? 0.14 * Math.sign(input.spin) : 0)));
    const deck = this.deck;
    const w = this.#toWorld(this.spin);
    const about = dot(w, deck);
    const tipping = mad(w, deck, -about);
    // Arms and hips can add some rotation, never much.
    const more = (now: number, want: number, most: number) => now + clamp((want - now) * 5, -most, most) * dt;
    if (flipping) {
      const local = this.#toLocal(w);
      local[0] = more(local[0], input.flip * -7, 24);
      local[1] = spinning ? more(local[1], input.spin * 7.5, 26) : local[1] * Math.exp(-dt * 6);
      // The hips stay square to the ground, or the flip would turn into a cartwheel.
      local[2] = more(local[2], -9 * this.left[1] * deck[1], 60);
      this.spin = local;
      return;
    }
    const level = cross(deck, n);
    // Upside down there is no telling which way is shorter: keep going the way it already turns.
    const under = dot(deck, n) < 0;
    const l = length(level);
    const angle = Math.atan2(l, dot(deck, n));
    let want = l > 1e-4 ? scale(level, (Math.min(angle * 7.5, 9) / l)) : ([0, 0, 0] as Vec3);
    if (under && dot(want, tipping) < 0) want = scale(normalize(tipping), 9);
    const change = sub(want, tipping);
    const c = length(change);
    const righted = mad(tipping, change, Math.min(1, (Math.min(c * 11, 42) * dt) / (c || 1)));
    this.spin = this.#toLocal(mad(righted, deck, spinning ? more(about, input.spin * 7.5, 30) : this.#comeRound(about, n, dt)));
  }

  /** The turn rate that brings the nose in line with the way the board will meet the water. */
  #comeRound(now: number, n: Vec3, dt: number) {
    const s = this.contact;
    const through = sub(this.velocity, s.flow);
    let ahead = mad(through, n, -dot(through, n));
    ahead = normalize(length(ahead) < 0.5 ? this.nose : ahead);
    const turn = Math.atan2(dot(cross(this.nose, ahead), this.deck), dot(this.nose, ahead));
    const most = 30 * dt;
    return now + clamp((clamp(turn, -1.2, 1.2) * 9 - now) * 9 * dt, -most, most);
  }

  #land() {
    this.airborne = false;
    const { normal, flow } = this.contact;
    const w = this.#toWorld(this.spin);
    const rel = sub(this.velocity, flow);
    const impact = Math.max(0, -dot(rel, normal));
    this.impact = impact;
    const tilt = Math.acos(clamp(dot(this.deck, normal), -1, 1));
    const flat = normalize(mad(rel, normal, -dot(rel, normal)));
    const line = Math.abs(dot(flat, this.nose));
    const { flip, from, top, nose } = this.#flight;
    // Turning from up the face to back down it takes no trick. Only what goes beyond that counts.
    // When flipping through vertical the heading is undefined. Use deck rotation then.
    const turned = Math.abs(flip) > Math.PI / 2 ? this.#flight.spin : this.#flight.heading;
    const spin = turned - Math.atan2(nose[2] * rel[0] - nose[0] * rel[2], nose[0] * rel[0] + nose[2] * rel[2]);
    const deg = 180 / Math.PI;
    if (this.manned) {
      const arm = scale(normalize(sub(this.rider.position, this.position)), this.#leg);
      this.rider.velocity = mad(add(this.velocity, scale(cross(w, arm), 0.4)), normal, 0);
      const bad = tilt > 1.0 || line < 0.5 || impact > HARD;
      if (this.air > 0.18 || bad)
        this.events.push({
          type: "land", air: this.air, height: top - from, spin: spin * deg, flip: flip * deg,
          quality: bad ? 0 : clamp((1 - tilt / 1.0) * 0.5 + (line - 0.5) + (1 - impact / HARD) * 0.25, 0, 1),
        });
      if (bad) this.fall("landing");
    }
    // Water stops most of the spin at once.
    this.spin = scale(this.spin, 0.35);
    // Legs and arms are ready for a landing, so a clean one is easier to hold than a surprise.
    this.#strain = -0.8;
  }

  #toWorld(v: Vec3) { return qRotate(this.rotation, v); }
  #toLocal(v: Vec3) { return qRotate(qConj(this.rotation), v); }
  #rotate(w: Vec3, dt: number) {
    const q = this.rotation;
    const l = this.#toLocal(w);
    const most = 14;
    this.spin = l.map((s) => clamp(s, -most, most)) as Vec3;
    const d = qMul([w[0], w[1], w[2], 0], q);
    this.rotation = qNormalize([q[0] + d[0] * dt * 0.5, q[1] + d[1] * dt * 0.5, q[2] + d[2] * dt * 0.5, q[3] + d[3] * dt * 0.5]);
  }
}
