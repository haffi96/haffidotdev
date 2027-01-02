/** A snowboard on the run: edges on snow, a body in the air, and what each trick is worth. It always moves in the same
 * small steps, so the same keys give the same run, and a replay only needs to remember the keys. */
import { add, clamp, cross, dot, lerp, mad, mix3, normalize, qBasis, scale, smoothstep, type Quat, type Vec3 } from "@haffi/engine/math";
import { center, gates, halfWidth, height, LENGTH, normal, powder, trunkNear } from "./piste.ts";

/** `steer` is 1 to the rider's left when looking downhill. `pace` is 1 to tuck and -1 to brake; in the air they are the two grabs. */
export type SnowInput = { steer: number; pace: number; jump: boolean };
export const HANDS_OFF: SnowInput = { steer: 0, pace: 0, jump: false };
export type Grab = "method" | "indy";
export type Trick = { id: number; name: string; points: number; clean: boolean };

export type SnowFrame = {
  /** Middle of the board's base, and how the board's line of travel lies: nose, up and left, without any lean. */
  position: Vec3;
  rotation: Quat;
  velocity: Vec3;
  speed: number;
  /** Lean in radians, positive to the left of the line of travel. */
  edge: number;
  /** 1 with the left foot in front, -1 with the right. It changes when the board lands backwards. */
  side: 1 | -1;
  /** How deep the legs are bent for a jump, how low the rider tucks, how far the board is turned across to brake. 0 to 1. */
  charge: number; tuck: number; brake: number;
  airborne: boolean;
  /** Seconds since take-off and height over the snow. */
  air: number; above: number;
  /** Seconds until the board comes down. */
  left: number;
  /** Radians turned since take-off, and how fast. */
  spin: number; whirl: number;
  grab?: Grab; grabbed: number;
  /** Seconds since the last landing, and how hard it was from 0 to 1. */
  landed: number; impact: number;
  /** Seconds since the fall, or -1. */
  fallen: number;
  /** 0 on the piste, 1 in deep snow. */
  deep: number;
  elapsed: number; points: number; nextGate: number; passed: number; falls: number;
  trick?: Trick;
  /** Over the line. The rider still brakes to a stop, but the clock and the points stand. */
  finished: boolean;
  /** The run's clock. It stops at the line. */
  time: number;
};

export const STEP = 1 / 120;
const G = 9.81, DOWN = 2.1;
export const PAR = 75, GATE = 150;
/** What everybody does after the line. */
const STOP: SnowInput = { steer: 0, pace: -1, jump: false };
/** From one heading to another, the short way round. */
export const turnTo = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const ease = (rate: number) => 1 - Math.exp(-rate * STEP);

/** What a landed jump is called and worth. */
export function judge(spin: number, side: 1 | -1, grab: Grab | undefined, held: number, air: number, backwards: boolean) {
  const turns = Math.round(Math.abs(spin) / Math.PI), caught = grab && held > 0.18;
  if (!turns && !caught && air < 0.75) return;
  const way = Math.sign(spin) * side > 0 ? "Frontside" : "Backside";
  const name = [backwards && turns && "Switch", turns && `${way} ${turns * 180}`, caught && (grab === "method" ? "Method" : "Indy")].filter(Boolean).join(" ") || "Big air";
  const points = 110 * turns + 90 * turns * turns + (caught ? 180 + 320 * Math.min(held, 1.5) : 0) + 120 * Math.max(0, air - 0.5);
  return { name, points: Math.round(points * (backwards && turns ? 1.2 : 1) * (turns && caught ? 1.25 : 1) / 10) * 10 };
}

export class Snowboard {
  #p: Vec3 = [0, height(0, 0), 0];
  #v: Vec3 = [0, 0, 0];
  #up: Vec3 = normal(0, 0);
  #heading = 0;
  #side: 1 | -1;
  #edge = 0; #charge = 0; #tuck = 0; #brake = 0;
  #held = false;
  #airborne = false; #air = 0; #above = 0; #left = 0;
  #spin = 0; #whirl = 0; #grab: Grab | undefined; #grabbed = 0;
  #landed = 9; #impact = 0; #fallen = -1;
  #ticks = 0; #rest = 0;
  #points = 0; #gate = 0; #passed = 0; #falls = 0; #trick: Trick | undefined; #tricks = 0;
  #finished = false; #time = 0;

  /** The foot this rider likes in front. Riding the other way is switch. */
  readonly natural: 1 | -1;
  constructor(natural: 1 | -1 = 1) { this.natural = this.#side = natural; }

  get ticks() { return this.#ticks; }

  /** Runs on by `dt` in small steps, asking before each one what is held. */
  step(dt: number, input: () => SnowInput) {
    // A whisker of slack, or adding up the same time in other pieces could lose a step.
    for (this.#rest += dt; this.#rest >= STEP - 1e-9; this.#rest -= STEP) this.tick(input());
  }

  tick(input: SnowInput) {
    const { steer, pace, jump } = this.#finished ? STOP : input;
    this.#ticks++;
    if (!this.#finished) this.#time = this.#ticks * STEP;
    this.#landed += STEP;
    if (this.#fallen >= 0) this.#slide();
    else if (this.#airborne) this.#fly(clamp(steer, -1, 1), pace);
    else this.#ride(clamp(steer, -1, 1), clamp(pace, -1, 1), jump);
    this.#held = jump;
    const [x, , z] = this.#p;
    if (this.#finished) return;
    const gate = gates[this.#gate];
    if (gate && z > gate.z) {
      if (Math.abs(x - gate.x) < gate.half) { this.#passed++; this.#points += GATE; }
      this.#gate++;
    }
    const trunk = this.#fallen < 0 && this.#above < 5 ? trunkNear(x, z, 0.28) : undefined;
    if (trunk && Math.hypot(...this.#v) > 4) this.#fall(0.25);
    else if (trunk) {
      // At walking pace it is only something to push off from.
      const out = normalize([x - trunk.x, 0, z - trunk.z + 1e-4]), room = trunk.radius + 0.281;
      this.#p = [trunk.x + out[0] * room, this.#p[1], trunk.z + out[2] * room];
      this.#v = mad(this.#v, out, Math.max(0, 0.6 - dot(this.#v, out)));
    }
    if (z >= LENGTH) {
      this.#finished = true;
      this.#points += Math.round(Math.max(0, PAR - this.#time) * 4) * 10;
    }
  }

  #ride(steer: number, pace: number, jump: boolean) {
    const n = normal(this.#p[0], this.#p[2]);
    this.#up = normalize(mix3(this.#up, n, ease(22)));
    const speed = Math.hypot(...this.#v), deep = powder(this.#p[0], this.#p[2]);
    this.#tuck += (Math.max(0, pace) - this.#tuck) * ease(6);
    this.#brake += (Math.max(0, -pace) - this.#brake) * ease(7);
    // A turn is asked for as a sideways pull. How far to lean and how tight it gets both follow from that and the speed.
    const pull = steer * (1.24 - 0.35 * this.#tuck) * (1 - 0.55 * this.#brake) * (1 - 0.3 * this.#charge);
    const lean = Math.atan(pull) * smoothstep(0.5, 5, speed);
    this.#edge += (lean - this.#edge) * ease(7.5);
    const held = Math.tan(this.#edge) * G;
    let turn = clamp(held / Math.max(speed, 2.4), -2.1, 2.1);
    // Left alone, a board drifts back towards the way down.
    const along = Math.atan2(center(this.#p[2] + 9) - center(this.#p[2]), 9) + clamp((center(this.#p[2]) - this.#p[0]) * 0.022, -0.3, 0.3);
    // Nobody rides back up the hill: a turn held too long becomes a traverse.
    const round = turnTo(along, this.#heading);
    if (round * turn > 0) turn *= smoothstep(1.2, 0.7, Math.abs(round));
    turn += turnTo(this.#heading, along) * 0.85 * (1 - Math.abs(steer)) * (1 - 0.5 * this.#tuck);
    this.#heading += turn * STEP;

    const [x, z] = [this.#p[0], this.#p[2]], off = x - center(z), stray = Math.abs(off) - halfWidth(z) - 6;
    // The forest closes in. Whoever rides into it is steered back out.
    if (stray > 0) this.#heading += turnTo(this.#heading, -Math.sign(off) * 0.7) * ease(2 + stray);
    const nose = this.#nose(n), left = cross(n, nose);
    let along_ = dot(this.#v, nose), across = dot(this.#v, left);
    // The edge holds. What slips is lost as spray.
    across *= Math.exp(-STEP * lerp(9, 3.5, this.#brake) * (1 - 0.45 * deep));
    const pull_ = -G * nose[1];
    const drag = (0.0088 - 0.0026 * this.#tuck) * along_ * along_ + 0.33 + 0.55 * deep * smoothstep(1, 8, speed) + 0.62 * Math.abs(Math.sin(this.#edge)) + 7.4 * this.#brake;
    along_ = Math.max(along_ + (pull_ - Math.sign(along_ || 1) * Math.min(drag, Math.abs(along_) / STEP + Math.abs(pull_))) * STEP, this.#brake > 0.5 ? 0 : -1);
    // A skate off the start, or out of a flat spot.
    if (along_ < 4.5 && this.#brake < 0.2) along_ += 2.6 * STEP;
    this.#v = add(scale(nose, along_), scale(left, across));

    // Bend, then spring. Letting go at the lip sends the board highest.
    let pop = 0;
    if (jump) this.#charge = Math.min(1, this.#charge + STEP * 2.4);
    else {
      if (this.#held && this.#charge > 0.05) pop = 1.2 + 1.9 * this.#charge;
      this.#charge *= Math.exp(-STEP * 9);
    }
    if (pop) this.#v = mad(this.#v, n, pop);
    const from = this.#p, next = mad(mad(from, this.#v, STEP), [0, -0.5 * G * STEP * STEP, 0], 1);
    const snow = height(next[0], next[2]), slope = normal(next[0], next[2]);
    const leaving = dot(this.#v, slope) - 0.5 * G * STEP;
    // Legs reach down over small bumps, so that only real edges throw the rider.
    if (pop || (next[1] > snow && leaving > 0.9)) {
      this.#p = next;
      this.#airborne = true; this.#air = this.#spin = this.#grabbed = 0;
      this.#grab = undefined;
      this.#whirl = turn * 0.5;
      this.#charge = pop ? this.#charge : 0;
      return;
    }
    const into = Math.min(0, dot(this.#v, slope));
    this.#v = mad(this.#v, slope, -into);
    const away = dot(this.#v, slope);
    if (away > 0) this.#v = mad(this.#v, slope, -away);
    this.#p = [next[0], snow, next[2]];
    this.#above = 0;
  }

  /** Seconds until the board meets the snow. */
  #until() {
    let p = this.#p, v = this.#v;
    const dt = 1 / 20;
    for (let t = 0; t < 4; t += dt) {
      p = mad(p, v, dt); v = mad(v, [0, -G, 0], dt);
      if (p[1] < height(p[0], p[2])) return t + dt * 0.5;
    }
    return 4;
  }

  #fly(steer: number, pace: number) {
    this.#air += STEP;
    this.#tuck *= 1 - ease(5); this.#brake *= 1 - ease(5); this.#edge *= 1 - ease(4); this.#charge *= 1 - ease(5);
    const left = this.#left = this.#until();
    // The body winds up with the arms, and lands on whichever half turn is nearest once let go.
    let want = steer * 7.4, rate = 5.5;
    if (Math.abs(steer) < 0.2) {
      const onward = this.#spin + this.#whirl * Math.min(left * 0.55, 0.45);
      const stop = Math.round(onward / Math.PI) * Math.PI;
      want = clamp((stop - this.#spin) / Math.max(0.1, Math.min(left * 0.7, 0.3)), -8, 8); rate = 12;
    }
    this.#whirl += (want - this.#whirl) * ease(rate);
    this.#spin += this.#whirl * STEP; this.#heading += this.#whirl * STEP;
    const reach = this.#air > 0.12 && left > 0.16 ? (pace > 0.4 ? "method" : pace < -0.4 ? "indy" : undefined) : undefined;
    if (reach) this.#grab = reach;
    this.#grabbed = clamp(this.#grabbed + (reach ? STEP : 0), 0, 9);
    if (!reach && this.#grabbed < 0.18) { this.#grabbed = 0; this.#grab = undefined; }

    this.#v = mad(this.#v, [0, -G, 0], STEP);
    this.#v = scale(this.#v, 1 - 0.0011 * Math.hypot(...this.#v) * STEP);
    this.#p = mad(this.#p, this.#v, STEP);
    const snow = height(this.#p[0], this.#p[2]), n = normal(this.#p[0], this.#p[2]);
    this.#above = this.#p[1] - snow;
    this.#up = normalize(mix3(this.#up, n, ease(lerp(1.2, 9, smoothstep(0.6, 0.1, left)))));
    if (this.#above > 0) return;

    this.#p[1] = snow; this.#above = 0; this.#airborne = false;
    const hard = Math.max(0, -dot(this.#v, n));
    const going = Math.atan2(this.#v[0], this.#v[2]);
    const off = turnTo(going, this.#heading), backwards = Math.abs(off) > Math.PI / 2;
    const askew = backwards ? Math.PI - Math.abs(off) : Math.abs(off);
    this.#v = mad(this.#v, n, hard);
    this.#landed = 0;
    this.#impact = smoothstep(0.6, 8, hard);
    if (backwards) { this.#heading += Math.PI; this.#side = this.#side > 0 ? -1 : 1; }
    if (this.#air > 0.25 && (askew > 0.95 || hard > 10.5)) return this.#fall(0.7);
    const clean = askew < 0.5 && hard < 8;
    this.#v = scale(this.#v, clean ? 1 : 0.82);
    const was = this.#side * (backwards ? -1 : 1) as 1 | -1;
    const seen = judge(this.#spin, was, this.#grab, this.#grabbed, this.#air, this.natural !== was);
    if (seen) {
      const points = clean ? seen.points : Math.round(seen.points / 20) * 10;
      this.#trick = { id: ++this.#tricks, name: seen.name, points, clean };
      this.#points += points;
    }
    this.#whirl = 0;
    // Keep the line: the board turns to where the rider is going, not the other way round.
    this.#heading += clamp(turnTo(this.#heading, going), -0.5, 0.5);
  }
  #fall(keep: number) {
    this.#fallen = 0; this.#falls++; this.#airborne = false; this.#above = 0;
    this.#grab = undefined; this.#grabbed = this.#whirl = this.#charge = 0;
    this.#v = scale(this.#v, keep);
  }
  #slide() {
    this.#fallen += STEP;
    const n = normal(this.#p[0], this.#p[2]);
    this.#up = normalize(mix3(this.#up, n, ease(8)));
    this.#v = mad(this.#v, [0, -G, 0], STEP);
    this.#v = mad(this.#v, n, -Math.min(0, dot(this.#v, n)));
    const speed = Math.hypot(...this.#v);
    this.#v = scale(this.#v, Math.max(0, 1 - 7.6 * STEP / Math.max(speed, 0.01)));
    this.#p = mad(this.#p, this.#v, STEP);
    const snow = height(this.#p[0], this.#p[2]);
    if (this.#p[1] < snow) this.#p[1] = snow;
    this.#edge = this.#tuck = this.#brake = 0;
    if (this.#fallen < DOWN) return;
    // Back on the board, pointing down the run and clear of the trees.
    const z = this.#p[2], x = center(z) + clamp(this.#p[0] - center(z), 1 - halfWidth(z), halfWidth(z) - 1);
    this.#p = [x, height(x, z), z];
    this.#heading = Math.atan2(center(z + 9) - center(z), 9);
    this.#v = scale(this.#nose(normal(x, z)), 3);
    this.#side = this.natural;
    this.#fallen = -1; this.#landed = 9;
  }

  /** The way the board points, lying on the slope. */
  #nose(up: Vec3): Vec3 {
    const f: Vec3 = [Math.sin(this.#heading), 0, Math.cos(this.#heading)];
    return normalize(mad(f, up, -dot(f, up)));
  }

  frame(): SnowFrame {
    const nose = this.#nose(this.#up), rest = Math.max(0, this.#rest);
    // The board is drawn where it is now, a fraction of a step past where it was last worked out.
    const p = mad(this.#p, this.#v, rest);
    if (!this.#airborne) p[1] = Math.max(p[1], height(p[0], p[2]));
    return {
      position: p, rotation: qBasis(cross(this.#up, nose), [...this.#up], nose), velocity: [...this.#v], speed: Math.hypot(...this.#v),
      edge: this.#edge, side: this.#side, charge: this.#charge, tuck: this.#tuck, brake: this.#brake,
      airborne: this.#airborne, air: this.#air, above: this.#above, left: this.#left, spin: this.#spin, whirl: this.#whirl,
      grab: this.#grab, grabbed: this.#grabbed, landed: this.#landed, impact: this.#impact, fallen: this.#fallen,
      deep: powder(p[0], p[2]), elapsed: this.#ticks * STEP + rest, points: this.#points, nextGate: this.#gate, passed: this.#passed, falls: this.#falls,
      trick: this.#trick, finished: this.#finished, time: this.#time,
    };
  }
}
