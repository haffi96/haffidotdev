import { add, clamp, dot, mad, qRotate, scale, sub, type Vec3 } from "@haffi/engine/math";
import { Recorder, readTake, type Take } from "@haffi/engine/replay";
import type { View } from "@haffi/engine/renderer";
import { JOINTS } from "@haffi/engine/rider/skeleton";
import type { Rider } from "@haffi/engine/rider/rider";
import type { RiderId } from "@haffi/engine/rider/cast";
import type { Gear } from "@haffi/engine/rider/gear";
import type { Wake } from "@haffi/engine/rider/wake";
import { surfacePoint, type Breaker } from "@haffi/engine/surface/breaker";
import { Eyes } from "./eyes.ts";
import { soundFrame, type SoundFrame } from "./sound.ts";
import { mood, type Surfer } from "./surfer.ts";

type Model = Pick<Rider, "gear" | "character" | "board" | "light" | "pose" | "mood">;

export const ANGLES = ["Director", "Chase", "Ahead", "Shore", "Crane", "Rider's eyes"] as const;
export type Angle = typeof ANGLES[number];
export type BestRide = {
  take: Take; score: number; barrel: number; rider: RiderId; gear: Gear;
  height: number; origin: number; material: number; startTime: number;
};
export type ReplaySettings = { angle: Angle; rate: number; paused: boolean; seek?: number; clip?: boolean };
export type ReplayAction =
  | { type: "restore"; ride: BestRide }
  | { type: "ghost"; on: boolean }
  | { type: "open" | "close" }
  | { type: "control"; settings: ReplaySettings };

// Board, lighting, wave contact, focus, sound, then world transforms for every joint.
const BOARD = 0, LIGHT = 7, CONTACT = 10, U = 13, FOCUS = 14, SPEED = 17, SOUND = 18, POSE = 30;
const WIDTH = POSE + JOINTS.length * 7;
const ROTATIONS = [BOARD + 3, ...JOINTS.map((_, i) => POSE + i * 7 + 3)];
const vector = (f: Float32Array, i: number): Vec3 => [f[i]!, f[i + 1]!, f[i + 2]!];

export const validRide = (ride: BestRide) => ride?.take?.stride === WIDTH + 1 &&
  ride.take.frames instanceof Float32Array && ride.take.frames.length >= 2 * ride.take.stride &&
  ride.take.frames.length % ride.take.stride === 0 && ride.height > 0 && ride.take.duration > 0;

export const beats = (score: number, barrel: number, seconds: number, best?: BestRide) =>
  !best || score > best.score || (score === best.score &&
    (barrel > best.barrel || (barrel === best.barrel && seconds > best.take.start + best.take.duration)));

/** One tape per active ride, bounded even if the player never falls. */
export class RideRecorder {
  #tape = new Recorder(WIDTH, 60, 30);
  #start?: number;
  #rider?: Model;
  score = 0;
  barrel = 0;

  clear() {
    this.#start = this.#rider = undefined;
    this.score = this.barrel = 0;
    this.#tape.clear();
  }

  sample(wave: Breaker, rider: Model, surfer: Surfer) {
    if (this.#rider && this.#rider !== rider) this.clear();
    this.#rider = rider;
    this.#start ??= wave.time;
    this.barrel = Math.max(this.barrel, surfer.barrel);
    const time = wave.time - this.#start;
    const frame = this.#tape.sample(time);
    if (frame) {
      frame.set(rider.board.position, BOARD);
      frame.set(rider.board.rotation, BOARD + 3);
      frame.set([rider.light.sky, rider.light.sun, rider.light.wet], LIGHT);
      frame.set(surfer.board.contact.position, CONTACT);
      frame[U] = surfer.board.contact.u;
      frame.set(surfer.focus.position, FOCUS);
      frame[SPEED] = surfer.board.speed;
      const s = soundFrame(surfer);
      frame.set([s.speed, s.cover, s.rail, s.pan, s.hand, s.pump, Number(s.kick), s.spin, s.air, Number(s.launch), s.impact, Number(s.fall)], SOUND);
      for (let i = 0; i < JOINTS.length; i++) {
        frame.set(rider.pose.position[i]!, POSE + i * 7);
        frame.set(rider.pose.rotation[i]!, POSE + i * 7 + 3);
      }
    }
    return time;
  }

  finish(wave: Breaker, material: number, best?: BestRide): BestRide | undefined {
    const rider = this.#rider;
    if (!rider || this.#start === undefined || wave.time - this.#start < 2 ||
      !beats(this.score, this.barrel, wave.time - this.#start, best)) return;
    const take = this.#tape.finish();
    if (!take || !beats(this.score, this.barrel, take.start + take.duration, best)) return;
    const startTime = this.#start + take.start;
    return {
      take, score: this.score, barrel: this.barrel, rider: rider.character.id as RiderId, gear: rider.gear,
      height: wave.options.height, material, startTime, origin: wave.front - (wave.time - startTime) * wave.options.peel,
    };
  }
}

const audio = (f: Float32Array): SoundFrame => ({
  speed: f[SOUND]!, cover: f[SOUND + 1]!, rail: f[SOUND + 2]!, pan: f[SOUND + 3]!,
  hand: f[SOUND + 4]!, pump: f[SOUND + 5]!, kick: f[SOUND + 6]! > 0.5, spin: f[SOUND + 7]!,
  air: f[SOUND + 8]!, launch: f[SOUND + 9]! > 0.5, impact: f[SOUND + 10]!, fall: f[SOUND + 11]! > 0.5,
});

function pose(rider: Model, f: Float32Array, shift: Vec3) {
  const set = (p: Vec3, q: number[], index: number) => {
    for (let k = 0; k < 3; k++) p[k] = f[index + k]! + shift[k]!;
    for (let k = 0; k < 4; k++) q[k] = f[index + k + 3]!;
  };
  set(rider.board.position, rider.board.rotation, BOARD);
  rider.light.sky = f[LIGHT]!;
  rider.light.sun = f[LIGHT + 1]!;
  rider.light.wet = f[LIGHT + 2]!;
  rider.mood = mood(f[SOUND + 1]!, f[SOUND + 8]!, f[SPEED]!);
  for (let i = 0; i < JOINTS.length; i++) set(rider.pose.position[i]!, rider.pose.rotation[i]!, POSE + i * 7);
}

/** Stage camera cuts ahead of launches and barrel entries. Precomputing the
 * edit from the tape keeps cuts identical when scrubbing in either direction. */
function direct(take: Take) {
  const { frames, stride, start } = take;
  const shots: { at: number; angle: Angle }[] = [{ at: 0, angle: "Shore" }];
  for (let i = 0; i < frames.length; i += stride) {
    const at = Math.max(0, frames[i]! - start - 0.35);
    const s = i + 1 + SOUND;
    const last = shots.at(-1)!;
    if (at - last.at < 1.65) continue;
    const angle = frames[s + 9]! > 0.5 ? "Ahead" : frames[s + 1]! > 0.55 ? "Chase"
      : frames[s + 11]! > 0.5 ? "Crane" : at - last.at < 4.2 ? last.angle
      : last.angle === "Shore" ? "Chase" : last.angle === "Chase" ? "Ahead" : last.angle === "Ahead" ? "Crane" : "Shore";
    if (angle !== last.angle) shots.push({ at, angle });
  }
  return shots;
}

export class RidePlayback {
  readonly ride: BestRide;
  readonly #frame = new Float32Array(WIDTH);
  readonly #later = new Float32Array(WIDTH);
  readonly #point = surfacePoint();
  readonly #shots;
  #eyes?: Eyes;
  settings: ReplaySettings = { angle: "Director", rate: 1, paused: false };
  time = 0;
  end: number;
  #previous = -1;
  #motion: boolean;

  constructor(ride: BestRide, motion: boolean) {
    this.ride = ride;
    this.#shots = direct(ride.take);
    this.#motion = motion;
    this.end = ride.take.duration;
  }

  /** Set while the picture is the rider's own. */
  get eyes() { return this.settings.angle === "Rider's eyes" ? this.#eyes : undefined; }

  control(settings: ReplaySettings) {
    if (settings.seek !== undefined || settings.angle !== this.settings.angle) this.#eyes?.cut();
    this.settings = settings;
    if (settings.seek !== undefined) this.time = clamp(settings.seek, 0, this.ride.take.duration);
    this.end = Math.min(this.ride.take.duration, settings.clip ? this.time + 10 * settings.rate : Infinity);
  }

  /** Anchor the ghost to the matching part of the new wave. Both the
   * peel speed and the wave height can change between catches. */
  ghost(rider: Model, wave: Breaker, elapsed: number) {
    const { take, origin, height } = this.ride;
    const time = elapsed - take.start;
    if (time < 0 || time > take.duration) return false;
    const f = this.#frame;
    readTake(take, time, f, ROTATIONS);
    const anchor = vector(f, CONTACT);
    const ratio = wave.options.height / height;
    const x = wave.front + ratio * (anchor[0] - origin - time * wave.options.peel / Math.sqrt(ratio));
    const target = wave.evaluate(x, f[U]!, this.#point);
    pose(rider, f, sub(target.position, anchor));
    return true;
  }

  frame(rider: Model, wave: Breaker, wake: Pick<Wake, "mark" | "splash" | "clear">, dt: number, aspect: number) {
    const settings = this.settings;
    if (!settings.paused) this.time = Math.min(this.end, this.time + dt * settings.rate);
    if (this.time >= this.end) settings.paused = true;
    const f = this.#frame;
    readTake(this.ride.take, this.time, f, ROTATIONS);
    wave.setTime(this.ride.startTime + this.time);
    pose(rider, f, [0, 0, 0]);
    const sound = audio(f);
    const step = this.time - this.#previous;
    if (step < 0 || step > 0.1) wake.clear();
    if (step > 0 && step <= 0.1) {
      const { position, rotation } = rider.board;
      const tail = mad(position, qRotate(rotation, [0, 0, 1]), -0.72);
      const wet = !sound.fall && !sound.air;
      wake.mark(wet ? tail : undefined, f[U]!, sound.rail, step);
      if (wet) {
        const side = qRotate(rotation, [Math.sign(sound.pan) || 1, 0, 0]);
        const push = Math.max(sound.rail, sound.pump);
        wake.splash(tail, add([0, 1.4 + push * 3, 0.45], scale(side, 1.4 + push * 4)),
          (250 + push * 1400) * step, 0.9, [-step * f[SPEED]!, 0, 0], 0.09 + push * 0.14);
      }
    }
    this.#previous = this.time;
    const position = vector(f, FOCUS);
    const view = settings.angle === "Rider's eyes" ? this.#within(rider, wave, aspect, position, sound) : this.#view(wave, aspect, position, sound);
    return { position, sound, speed: f[SPEED]!, view };
  }

  /** The tape has no velocities. They come from where the board, or the turning body in the air, is a moment later. */
  #within(rider: Model, wave: Breaker, aspect: number, focus: Vec3, sound: SoundFrame) {
    const { take } = this.ride, f = this.#frame, from = Math.min(this.time, take.duration - 0.05);
    const at = sound.fall || sound.air ? FOCUS : BOARD;
    readTake(take, from, this.#later);
    const start = vector(this.#later, at);
    readTake(take, from + 0.05, this.#later);
    return (this.#eyes ??= new Eyes(wave, !this.#motion)).watch({
      rider, time: wave.time, aspect, focus, way: scale(sub(vector(this.#later, at), start), 20), nose: qRotate(rider.board.rotation, [0, 0, 1]),
      u: f[U]!, cover: sound.cover, air: sound.air > 0, fallen: sound.fall, standing: 1, face: 1,
    });
  }

  #view(wave: Breaker, aspect: number, p: Vec3, sound: SoundFrame): View {
    let angle = this.settings.angle;
    if (angle === "Director") {
      for (const shot of this.#shots) {
        if (shot.at > this.time) break;
        angle = shot.angle;
      }
    }
    const tall = clamp((1 - aspect) * 1.6, 0, 1);
    const sweep = this.#motion ? Math.sin(this.time * 0.61) : 0;
    const offset: Vec3 = angle === "Ahead" ? [4.1 + 0.48 * sweep, 0.6, 2.25 - sound.cover * 0.7]
      : angle === "Chase" ? [-3.8, 0.5, 1.4 + 0.5 * sweep - 0.48 * sound.cover]
      : angle === "Crane" ? [-2.5 + 3.2 * sweep, 8.5, 6]
      : [3.5 + 4 * sweep, 1.5, 12.5];
    let eye = add(p, scale(offset, 1 + (sound.launch ? Math.min(0.25, sound.air * 0.35) : 0)));
    this.#point.u = this.#frame[U]!;
    const near = wave.nearest(eye, this.#point);
    const gap = dot(sub(eye, near.position), near.normal);
    if (gap < 0.5 && gap > -1) eye = mad(eye, near.normal, 0.5 - gap);
    const target = add(p, [angle === "Chase" ? 1 : 0, 0.1, 0]);
    const fov = angle === "Shore" ? 0.47 : angle === "Crane" ? 0.75 : angle === "Chase" ? 0.96 : 0.72;
    return { eye, target, fov: fov + 0.28 * tall };
  }
}
