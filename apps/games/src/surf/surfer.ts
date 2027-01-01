/** Someone surfing: turns what the player asks for into board steering, and the board's motion into a body. */
import { add, clamp, cross, dot, length, lerp, mad, mix3, normalize, qAxis, qBetween, qMul, qRotate, qSlerp, scale, smoothstep, sub, type Quat, type Vec3 } from "@haffi/engine/math";
import type { Rider } from "@haffi/engine/rider/rider";
import { Arms, standOnBoard, Tail } from "@haffi/engine/rider/ride";
import { jointIndex } from "@haffi/engine/rider/skeleton";
import type { Wake } from "@haffi/engine/rider/wake";
import { boardRelease, boardReleases, type BoardRelease } from "@haffi/engine/sim/kickflip";
import { Body } from "@haffi/engine/sim/body";
import { Board, rocker, LOW as LEG_LOW, TALL as LEG_TALL } from "@haffi/engine/sim/board";
import { surfacePoint, type Breaker } from "@haffi/engine/surface/breaker";

export type Controls = {
  /** On the water: up the face is 1, down it is -1. In the air: spin. */
  steer: number;
  /** On the water: ahead of the break is 1, back into the barrel is -1. In the air: flip. */
  pace: number;
  /** Hold to load a jump. In flight, tap to flick the board or hold for a grab. */
  press: boolean;
};
export const HANDS_OFF: Controls = { steer: 0, pace: 0, press: false };

/** Columns of the face a board can hold, low and high. */
const LOW = 34;
const HIGH = 46.5;
/** Column from which a rider can jump off the top. */
const LIP = 54;
const MEANT = 0.35;
/** From the bottom of the board, where the water acts, up to the deck, where it is drawn from. Metres. */
const THICK = 0.055;
/** A grin for the barrel and for big air, and cloth that flaps with speed. */
export const mood = (cover: number, air: number, speed: number) => ({
  smile: 0.06 + 0.8 * Math.max(smoothstep(0.35, 0.9, cover), smoothstep(0.3, 0.9, air)), wind: clamp(speed / 13, 0.15, 1),
});

/** Phase from which the way up is clear of the lip. */
const AHEAD = -0.24;
const BACK_FINGER = jointIndex("middle2L");

export class Surfer {
  board: Board;
  /** Line held when the player lets go: height on the face, and distance behind the falling lip. */
  line = { u: 41, phase: 0.45 };
  crouch = 0.4;
  lean = 0;
  /** Seconds spent under the lip in this ride. */
  barrel = 0;
  up: Vec3 = [0, 1, 0];
  /** Seconds since the ride ended, or undefined while riding. */
  lost: number | undefined;
  /** How far the player has loaded a jump, 0 to 1. */
  charge = 0;
  #pop = 0;
  /** In the air on purpose, so the stick turns the rider. */
  #sent = false;
  /** Whether this flight is a jump that was asked for. */
  get sent() {
    return this.#sent && this.board.airborne;
  }
  /** What was held at take-off. It only counts as a trick once let go of, or held on to for `MEANT` seconds. */
  #held: { steer: number; pace: number; press: boolean } = { steer: 0, pace: 0, press: false };
  /** How far the drawn board is tipped forwards to keep its tail out of the water, radians. */
  #tip = 0;
  /** How far it is raised for the same reason, metres. */
  #lift = 0;
  /** Extra climb that cancels the steady slide down the face. */
  #trim = 0;
  /** Time committed to a long drop, beyond a normal bottom turn. */
  #drop = 0;
  /** How strongly to guide the return under the lip after a long drop. */
  #return = 0;
  /** Seconds for which a climb to a jump still counts, and whether it has got ahead of the lip. */
  #send = 0;
  #ahead = false;
  /** Seconds the jump has been held for, and steered away from. */
  #asked = 0;
  #away = 0;
  /** After a landing the rider steadies before asking much of the board. */
  #settle = 0;
  readonly #wave: Breaker;
  /** The rider once they have come off, drawn from this instead of a stance. */
  body: Body | undefined;
  /** Strength of the current rail grab, from 0 to 1. */
  grab = 0;
  /** Contact strengths for spray, the camera and sound. */
  skim = 0;
  pump = 0;
  #climbing = false;
  #lip = Infinity;
  #land = Infinity;
  #landing = 0;
  /** A signed reach towards the nose (+) or the tail (-). */
  trick = 0;
  #tap = 0;
  #tapSteer = 0;
  #tapPace = 0;
  #released = false;
  #kick = Infinity;
  release?: BoardRelease;
  /** Normalized board rotation progress. Infinity until a release this flight. */
  get kick() { return this.release ? this.#kick / boardReleases[this.release].seconds : Infinity; }
  #tail = new Tail();
  #arms = new Arms();
  #impact = 0;
  #near = surfacePoint();
  #spot = surfacePoint();
  #light = { sky: 1, sun: 1 };

  constructor(wave: Breaker) {
    this.#wave = wave;
    this.board = new Board(wave, 0, 41);
  }

  restart(phase = -0.1) {
    this.board = new Board(this.#wave, phase, 41);
    this.line = { u: 41, phase: 0.45 };
    this.lost = undefined;
    this.barrel = 0;
    this.lean = 0;
    this.crouch = 0.4;
    this.#drop = this.#return = 0;
    this.charge = this.#trim = this.#pop = this.#send = this.#asked = this.#away = this.#settle = this.grab = this.#impact = this.#tip = this.#lift = 0;
    this.skim = this.pump = this.#landing = this.trick = this.#tap = 0;
    this.#climbing = this.#released = false;
    this.release = undefined;
    this.#lip = this.#land = this.#kick = Infinity;
    this.body = undefined;
    this.#sent = false;
    this.#arms = new Arms();
    this.#tail = new Tail();
  }

  /** How enclosed the rider feels. Beyond the falling lip the water opens up again. */
  get enclosure() {
    const { phase } = this.board.contact;
    const { height, throwDistance } = this.#wave.options;
    const edge = height * throwDistance * Math.min(phase, 1);
    return smoothstep(0.3, 1, phase) * smoothstep(2.8, 2.2, phase)
      * smoothstep(edge + 1, edge - 1, this.board.position[2]);
  }

  /** Whether the lip has closed over the rider. */
  get covered() {
    const { phase } = this.board.contact;
    const { height, throwDistance } = this.#wave.options;
    // A rider out on the flats can be alongside the barrel without being inside it.
    return phase > 0.55 && phase < 2.6 && this.board.afloat &&
      this.board.position[2] < height * throwDistance * Math.min(phase, 1);
  }

  /** Takes one step of physics, at most `STEP` long. */
  step(dt: number, { steer, pace, press }: Controls) {
    const b = this.board;
    const s = b.contact;
    const { peel, phaseLength } = this.#wave.options;
    const flying = b.airborne;
    // A sustained drop aims the nose further across the trough. As the wave
    // catches up, use the remaining momentum to carve back along the wall.
    this.#drop = steer < -0.5 && !flying ? this.#drop + dt : 0;
    const extended = smoothstep(1.15, 1.95, this.#drop);
    this.#return = Math.max(extended, this.#return - dt * 0.14);
    const runout = extended * smoothstep(1.45, 0.7, s.phase);
    if (!flying) {
      if (Math.abs(steer) > 0.05) this.line.u = clamp(s.u, LOW + 1, HIGH - 1);
      this.line.phase = clamp(this.line.phase - pace * dt * 0.62, -2.55, 1.85);
    }

    // Aim the board so that its path through the moving water follows the line the rider wants.
    // Loading a jump lets the rider run past the safe height and off the top.
    // Once clearly asked for, the jump happens: letting go early, or reaching for a spin too soon, does not call it off.
    // Steering down for a while does.
    if (press && steer > 0.2 && !flying) {
      this.#asked += dt;
      this.#send = this.#asked > 0.3 ? 2.5 : 1;
      this.#away = 0;
    } else {
      this.#asked = 0;
      this.#away = steer < -0.2 ? this.#away + dt : 0;
      // The clock only runs once the way up is clear: getting out from deep in the barrel takes as long as it takes.
      const running = this.#ahead || this.#send <= 1 ? dt : 0;
      // Skipping over a bump is not the jump that was asked for.
      this.#send = this.sent || this.#away > (this.#send > 1 ? 1.2 : 0) ? 0 : Math.max(0, this.#send - running);
    }
    const send = this.#send > 0 ? 1 : 0;
    // Behind the curl the lip hangs overhead. The rider first runs low along the face to get ahead of it, then goes up.
    // Leave room for the curl to gain ground while the board is pointed uphill.
    if (!send) this.#ahead = false;
    else if (s.phase < AHEAD - 0.07) this.#ahead = true;
    const wait = send && !this.#ahead;
    if (wait) steer = 0;
    else if (send) steer = Math.max(steer, 0.9);
    const top = HIGH + (this.#ahead ? 14 * smoothstep(-0.08, -0.2, s.phase) : 0);
    const rise = dot(b.velocity, s.up);
    // Load the high rail once per climb. The rider pushes back as upward
    // travel slows, using the leg spring and rail forces to drive the return.
    this.#land += dt;
    this.#lip += dt;
    if (send || flying || !b.manned) {
      this.#climbing = false;
      this.#lip = Infinity;
    } else if (s.u < HIGH - 2) this.#climbing = false;
    else if (s.u >= HIGH && rise > 2 && steer > 0.15 && this.#lip > 0.85) this.#climbing = true;
    if (this.#climbing && (rise < 1.6 || steer < -0.2)) {
      this.#climbing = false;
      this.#lip = 0;
    }
    const load = smoothstep(0, 0.10, this.#lip) * smoothstep(0.21, 0.10, this.#lip);
    this.pump = smoothstep(0.11, 0.25, this.#lip) * smoothstep(0.54, 0.25, this.#lip);
    const guard = smoothstep(top, top + 5, s.u + (Math.max(0, rise) / Math.max(0.1, s.stretch)) * 0.3);
    const low = (wait ? 38 : this.line.u) - s.u;
    this.#trim = flying || Math.abs(steer) > 0.05 ? this.#trim * (1 - dt) : clamp(this.#trim + low * dt * 0.15, -1.5, 3.5);
    const hold = clamp(low * 0.6 + this.#trim, -3.5, 4.5);
    const drive = steer > 0 ? 8.5 + send * 4 : 8 + runout * 6;
    const climb = (hold + clamp(hold - rise, -3, 3) * 0.6) * (1 - Math.abs(steer))
      + steer * drive * (1 - guard) - guard * 6 - this.pump * 2.7;
    const deep = smoothstep(0.48, 1.16, s.phase) * this.#return;
    const behind = s.phase - (send ? Math.min(this.line.phase, -0.55) : this.line.phase);
    const pacing = peel + clamp(behind * (send ? 9 : 3), -4, send ? 5.5 : 4) - 2.2 * runout;
    // Rejoin low to avoid slamming into the underside of the curl.
    const safe = clamp((37 - s.u) * 0.65 - rise * 0.75, -4, 2.5);
    const want = add([pacing + clamp(pacing - b.velocity[0], -4, 4) * 0.8, 0, 0], scale(s.up, lerp(climb, safe, send ? 0 : deep)));
    const through = sub(want, s.flow);
    const aim = normalize(mad(through, s.normal, -dot(through, s.normal)));
    const off = Math.atan2(dot(cross(b.nose, aim), b.deck), dot(b.nose, aim));
    const drift = (peel - b.velocity[0]) / phaseLength;

    // Legs: fold under the lip and when the wave pushes back; load and spring for a jump.
    if (press && !flying) this.charge = Math.min(1, this.charge + dt * 3.5);
    else if (this.charge > 0) {
      // Let go on the way up and the rider stays coiled until the lip.
      if (!send || s.u > LIP || flying) {
        if (this.charge > 0.25 && s.u > LIP && !flying) this.#pop = 0.3;
        this.charge = 0;
      }
    }
    this.#pop = Math.max(0, this.#pop - dt);
    this.#settle = Math.max(0, this.#settle - dt);
    const tight = smoothstep(0.35, 1.1, s.phase) * smoothstep(3, 2.2, s.phase);
    const rest = clamp(0.28 + tight * 0.45 + Math.abs(b.turning) * 0.06 + 0.39 * smoothstep(0, 0.45, this.#settle), 0, 1);
    const fold = flying ? 0.5 : this.#pop > 0 ? -0.6 : Math.max(rest + load * 0.24 - this.pump * 0.31, this.charge * 1.05);

    const held = this.#held;
    if (Math.abs(steer) < 0.15 || steer * held.steer < 0) held.steer = 0;
    if (Math.abs(pace) < 0.15 || pace * held.pace < 0) held.pace = 0;
    held.press &&= press;
    if (b.air > MEANT) held.steer = held.pace = 0;
    if (b.air > MEANT) held.press = false;
    const free = b.airborne && this.#sent;
    const spin = free && !held.steer ? steer : 0;
    let flip = free && !held.pace ? -pace : 0;
    // Remember the strongest direction during a fresh tap. On touchscreens
    // the steering finger often comes up a frame before the jump finger.
    this.#kick += dt;
    if (free && !press) {
      if (this.#tap > 0 && this.#tap < 0.18 && b.velocity[1] > 1 && !this.release) {
        this.release = Math.abs(this.#tapPace) > Math.max(0.35, Math.abs(this.#tapSteer))
          ? this.#tapPace > 0 ? "heel" : "double"
          : this.#tapSteer > 0.25 ? "shove" : this.#tapSteer < -0.25 ? "tre" : "kick";
        this.#kick = 0;
      }
      this.#released = true;
      this.#tap = this.#tapSteer = this.#tapPace = 0;
    } else if (free && this.#released && press) {
      if (Math.abs(steer) > Math.abs(this.#tapSteer)) this.#tapSteer = steer;
      if (Math.abs(pace) > Math.abs(this.#tapPace)) this.#tapPace = pace;
      this.#tap = b.velocity[1] <= 1 || this.release ? Infinity : this.#tap + dt;
      // A vertical flick releases the deck. Hold longer to commit the whole body.
      if (this.#tap < 0.18) flip = 0;
    }
    const tuck = free && press && !held.press && this.kick >= 1 && (this.#tap === 0 || this.#tap >= 0.18);
    const reach = tuck && Math.abs(spin) > 0.25 ? Math.sign(spin) : 0;
    this.trick += (reach - this.trick) * (1 - Math.exp(-dt * 13));
    b.step(dt, {
      turn: clamp(off * 3 - b.turning * 0.25, -4, 4),
      drag: clamp(Math.exp(-behind * 2.2 - drift * 2.6 - runout * 2), 0.18, 9),
      crouch: fold, spin, flip, tuck,
    });
    if (flying !== b.airborne) {
      if (flying) {
        this.#settle = 0.18 + 0.36 * smoothstep(1, 9, b.impact);
        this.line.u = Math.min(this.line.u, 42);
        this.#impact = clamp(b.impact / 9, 0, 1);
        this.#landing = this.#impact;
        this.#land = 0;
        if (this.kick < 1) b.fall("landing");
      }
      else {
        this.#takeoff({ steer, pace, press }, false);
      }
    }
    // Off the top: letting go of a loaded crouch, or running out of face with one, throws rider and board into the air.
    const lip = !b.airborne && ((this.#pop > 0 && s.u > LIP) || (send && s.u > 57));
    // Far ahead of the curl the face rounds off, and a fast climb leaves the water before the top.
    const early = b.airborne && b.air < 0.12 && !this.#sent && send;
    if (b.manned && b.velocity[1] > 3 && s.phase < AHEAD && (lip || early)) {
      this.#launch();
      this.#takeoff({ steer, pace, press }, true);
      this.charge = this.#pop = 0;
    }

    this.grab += ((tuck ? 1 : 0) - this.grab) * (1 - Math.exp(-dt * 11));
    this.body?.step(dt);

    if (this.covered && b.manned) this.barrel += dt;
    const gone = s.phase > 2.75 || s.phase < -3.4 || (s.u > 76 && !b.airborne) || !Number.isFinite(b.position[0]);
    if (gone) b.fall("lip");
    if (!b.manned) this.lost = (this.lost ?? 0) + dt;

    // The drawn body follows the simulated legs.
    // Knees bend further when the board banks under the hips or the rider absorbs a hit.
    // Set the hips into the turn before the load peaks, then absorb it with the knees.
    const brace = b.airborne ? 0 : 0.21 * smoothstep(0, 0.18, Math.abs(dot(b.left, s.normal)))
      + 0.18 * smoothstep(1, 2.8, b.load) + 0.14 * Math.abs(steer) + 0.1 * this.enclosure;
    const c = clamp(1 - (b.leg - LEG_LOW) / (LEG_TALL - LEG_LOW) + brace, 0, 1);
    this.crouch += (c - this.crouch) * (1 - Math.exp(-dt * 24));
    this.lean += (clamp(b.turning * 0.46 + steer * 0.36, -1, 1) * (flying ? 0.3 : 1) - this.lean) * (1 - Math.exp(-dt * 10));
    if (b.manned) this.up = normalize(sub(b.rider.position, b.position));
  }

  /** What a camera should follow. */
  get focus(): { position: Vec3; velocity: Vec3 } {
    const { board, body } = this;
    return body ? { position: body.middle, velocity: body.velocity[2]! } : { position: mad(board.position, this.up, lerp(1.05, 0.75, this.crouch)), velocity: board.velocity };
  }

  #takeoff(controls: Controls, sent: boolean) {
    this.#kick = this.#land = Infinity;
    this.release = undefined;
    this.#tap = this.#tapSteer = this.#tapPace = 0;
    this.#released = false;
    this.#sent = sent;
    this.#held = controls;
  }

  /** Off the lip, a surfer picks the spot to come down on: the face, just ahead of the falling lip. */
  #launch() {
    const b = this.board;
    const { peel, phaseLength, height } = this.#wave.options;
    const [vx, vy, vz] = b.velocity;
    // The climb supplies the launch speed. Fully loaded legs add up to 1.1 m/s.
    const compression = Math.min(1, Math.max(this.charge, this.#pop / 0.3));
    const over = height + 0.4 + 1.2 * compression - b.position[1];
    const rise = clamp(Math.sqrt(2 * 9.81 * Math.max(0.5, over)), 4.5, Math.max(6 + (height - 6) * 0.58, vy * 1.05) + compression * 1.1);
    const time = (rise + Math.sqrt(rise * rise + 2 * 9.81 * Math.max(0.5, b.position[1] - 1.8))) / 9.81;
    const land = this.#wave.evaluate(this.#wave.front, 45, this.#spot);
    const x = clamp(peel - ((-0.35 - b.contact.phase) * phaseLength) / time, peel - 4, peel + 4);
    const z = clamp((land.position[2] + 0.6 - b.position[2]) / time, lerp(0.35, 1.8, smoothstep(-0.4, AHEAD, b.contact.phase)), 3);
    b.launch([lerp(vx, x, 0.85), rise, Math.max(z, lerp(vz, z, 0.85))]);
  }

  /** Poses the rider for drawing. */
  pose(rider: Pick<Rider, "pose" | "board" | "light" | "mood">, wake: Pick<Wake, "mark" | "splash">, dt: number, entry?: { height: number; rotation: Quat; weight: number }) {
    const b = this.board;
    const { time } = this.#wave;
    // Hulls ride with the tail sunk in the hole they push into the water. That hole is not drawn, so the tail is lifted instead.
    const clear = (along: number) => {
      let least = 1;
      for (const side of [-0.14, 0.14]) {
        const p = mad(mad(mad(b.position, b.nose, along), b.deck, rocker(along) + THICK), b.left, side);
        this.#spot.u = b.contact.u;
        this.#wave.nearest(p, this.#spot);
        least = Math.min(least, dot(sub(p, this.#spot.position), this.#spot.normal));
      }
      return least;
    };
    const wet = !b.airborne && b.manned;
    const swift = 1 - Math.exp(-dt * 22);
    this.#tip += ((wet ? clamp(0.03 - clear(-0.78), 0, 0.15) / 0.78 : 0) - this.#tip) * swift;
    this.#lift += ((wet ? clamp(0.015 - Math.min(clear(-0.35) + this.#tip * 0.35, clear(0.4) - this.#tip * 0.4), 0, 0.14) : 0) - this.#lift) * swift;
    const trim = qMul(b.rotation, qAxis([1, 0, 0], this.#tip));
    let rotation = trim;
    if (entry) {
      // Interpolate heading independently of the deck normal. A long turn
      // between differently tilted surfaces otherwise lifts the fins clear.
      const up: Vec3 = [0, 1, 0];
      const normal = mix3(qRotate(entry.rotation, up), qRotate(trim, up), entry.weight);
      const turn = qSlerp(entry.rotation, trim, entry.weight);
      rotation = qMul(qBetween(qRotate(turn, up), normal), turn);
    }
    const position = mad(b.position, b.deck, THICK + this.#lift);
    if (entry) position[1] = lerp(entry.height, position[1], entry.weight);
    this.#arms.dt = Math.min(dt, 1 / 30);
    const flick = b.airborne && this.release && this.kick < 1
      ? boardRelease(position, rotation, b.deck, THICK, this.kick, this.release) : undefined;
    rider.board = flick?.board ?? { position, rotation };
    this.skim = 0;
    const ease = 1 - Math.exp(-dt * 8);
    this.#light.sky += (clamp(b.contact.sky, 0, 1) - this.#light.sky) * ease;
    this.#light.sun += (clamp(b.contact.sun, 0, 1) - this.#light.sun) * ease;
    rider.light = { sky: lerp(0.55, 1, this.#light.sky), sun: this.#light.sun * 0.85, wet: 0.75 };
    rider.mood = mood(this.enclosure, b.airborne ? b.air : 0, b.speed);
    // The rider's own speed, against air that stands still outside the wave's frame.
    const { velocity } = this.focus;
    const wind: Vec3 = [-velocity[0], -velocity[1], -velocity[2] - this.#wave.options.celerity * 0.6];

    if (!b.manned) {
      wake.mark(undefined, b.contact.u, 0, dt);
      this.body ??= new Body(this.#wave, rider.pose, b.contact.u, (p) => add(b.rider.velocity, cross(b.tumble, sub(p, b.rider.position))));
      this.body.write(rider.pose);
      if (dt > 0) {
        this.#tail.update(rider.pose, scale(wind, 0.5), Math.min(dt, 1 / 30));
        for (const { at, speed } of this.body.hits) {
          const back = scale(sub(b.contact.flow, velocity), 0.12);
          wake.splash(at, add([0, 1.2 + speed * 0.22, 0.6], back), speed * 160 * dt, 1.1 + speed * 0.1, [0, 0, 0], 0.25);
        }
      }
      return;
    }

    const ahead = normalize(b.velocity);
    const freeHand = !entry && wet && this.grab < 0.01;
    standOnBoard(rider.pose, {
      board: flick?.feet ?? position, boardRotation: rotation, up: this.up, side: 1,
      crouch: this.crouch + (flick?.crouch ?? 0), lean: this.lean, time,
      motion: {
        lip: this.#lip < 0.7 ? this.#lip : undefined, land: this.#land < 0.6 ? this.#land : undefined,
        impact: this.#landing, air: this.sent ? b.air : undefined, trick: this.trick,
        kick: flick ? this.kick : undefined, release: this.release,
      },
      trail: freeHand ? (shoulder) => {
        this.#near.u = b.contact.u;
        const { position, normal, flow } = this.#wave.nearest(shoulder, this.#near);
        return { position, normal, drift: sub(flow, b.velocity) };
      } : undefined,
      grab: this.grab, arms: this.#arms,
      look: add(position, [ahead[0] * 12 + 4, lerp(1.6, 2.6, clamp(this.lean, 0, 1)), ahead[2] * 6 + 1]),
    });
    if (dt > 0) this.#tail.update(rider.pose, scale(wind, 0.5), Math.min(dt, 1 / 30));

    if (entry && entry.weight < 0.7) return;
    if (this.#impact && dt > 0) {
      const power = this.#impact;
      this.#impact = 0;
      for (const out of [1, -1])
        wake.splash(mad(position, b.left, out * 0.2), add(scale(b.left, out * (2 + power * 4)), scale(b.contact.normal, 2 + power * 4)), Math.round(power * 380), 1.4 + power, [0, 0, 0], 0.2);
    }
    const tail = mad(position, b.nose, -0.72);
    // The outside fan follows the loaded rail, even as the rider starts leaning into the next turn.
    const bank = -dot(b.left, b.contact.normal);
    const pressure = smoothstep(0.005, 0.13, b.wet) * smoothstep(3, 11, b.speed)
      * (entry ? smoothstep(0.7, 1, entry.weight) : 1);
    const work = pressure * clamp(0.65 * this.pump + Math.abs(bank) * 3.6 + b.stall + Math.abs(b.slip) * 0.42 + Math.max(0, b.load - 1) * 0.17, 0, 1);
    if (b.afloat && dt > 0) {
      const path = scale(sub(b.velocity, b.contact.flow), dt);
      const out = bank > 0 ? -1 : 1;
      // Eject in the moving water frame. Ignoring its velocity lets the rising
      // face overtake the spray before it clears the board.
      const back = mad(b.contact.flow, sub(b.contact.flow, b.velocity), 0.12);
      for (const side of [-1, 1]) {
        const fan = side === out ? work : 0;
        const rail = mad(mad(mad(position, b.nose, -0.51), b.left, side * 0.21), b.contact.normal, 0.02);
        const throwOut = add(add(scale(b.left, side * (1.2 + fan * 5.6)), scale(b.contact.normal, 1.55 + fan * 5.2)), back);
        wake.splash(rail, throwOut, (720 * pressure + 2700 * fan) * dt, 0.7 + fan * 1.15, path, 0.08 + fan * 0.19, 0.12, scale(b.left, side));
      }
    }
    let hand;
    if (freeHand) {
      // The last finger joint is 44 mm short of the tip on the base body.
      const pose = rider.pose;
      const tip = mad(pose.position[BACK_FINGER]!, qRotate(pose.rotation[BACK_FINGER]!, pose.skeleton.offset[BACK_FINGER]!), 0.044 / 0.045);
      const contact = this.#wave.nearest(tip, this.#near);
      const gap = sub(contact.position, tip);
      const depth = dot(gap, contact.normal);
      if (depth > 0 && length(gap) < 0.12) hand = contact;
      if (hand) this.skim = smoothstep(0, 0.026, depth);
      if (hand && dt > 0) {
        const flow = sub(contact.flow, b.velocity);
        const spray = mad(scale(flow, 0.24), contact.normal, 1.25);
        wake.splash(contact.position, spray, 560 * dt * this.skim, 0.48, scale(flow, -dt), 0.04, 0.035);
      }
    }
    if (!entry) wake.mark(b.afloat ? tail : undefined, b.contact.u, work, dt, hand);
  }
}
