import type { Renderer } from "@haffi/engine/renderer";
import type { Rider } from "@haffi/engine/rider/rider";
import type { RiderId } from "@haffi/engine/rider/cast";
import type { Wake } from "@haffi/engine/rider/wake";
import type { Breaker } from "@haffi/engine/surface/breaker";
import { beats, RidePlayback, RideRecorder, validRide, type BestRide, type ReplayAction } from "../surf/replay.ts";
import type { Surfer } from "../surf/surfer.ts";
import type { GameEvent } from "./messages.ts";

/** Lives alongside the simulation on either the worker or the page.
 * A separate model keeps a replay or a ghost from changing the player's kit. */
export class Reel {
  readonly recorder = new RideRecorder();
  readonly #wave: Breaker;
  readonly #renderer: Renderer;
  readonly #wake: Wake;
  readonly #motion: boolean;
  readonly #load: (id: RiderId) => Promise<Rider>;
  readonly #emit: (event: GameEvent) => void;
  #best?: RidePlayback;
  #actor?: Rider;
  #resumeAt?: number;
  #ghost = false;
  #request = 0;
  #elapsed = 0;

  constructor(renderer: Renderer, wave: Breaker, wake: Wake, motion: boolean, load: (id: RiderId) => Promise<Rider>, emit: (event: GameEvent) => void) {
    this.#renderer = renderer;
    this.#wave = wave;
    this.#wake = wake;
    this.#motion = motion;
    this.#load = load;
    this.#emit = emit;
  }

  get active() {
    return this.#resumeAt !== undefined;
  }

  #hideGhost() {
    if (this.#actor && this.#renderer.actors.at(-1) === this.#actor) this.#renderer.actors.pop();
  }

  finish() {
    this.#hideGhost();
    const ride = this.recorder.finish(this.#wave, this.#renderer.materialOrigin, this.#best?.ride);
    this.recorder.clear();
    if (!ride) return;
    this.#best = new RidePlayback(ride, this.#motion);
    this.#emit({ type: "bestRide", ride });
    if (this.#ghost) void this.#prepare(false);
  }

  capture(rider: Rider, surfer: Surfer) {
    const time = this.recorder.sample(this.#wave, rider, surfer);
    if (this.#ghost && this.#actor && this.#best?.ride.rider === this.#actor.character.id &&
      this.#best.ghost(this.#actor, this.#wave, time)) {
      if (this.#renderer.actors.at(-1) !== this.#actor) this.#renderer.actors.push(this.#actor);
    } else this.#hideGhost();
  }

  async #prepare(play: boolean) {
    const best = this.#best;
    if (!best) return;
    const request = ++this.#request;
    const { rider, gear, startTime, height, origin, material } = best.ride;
    try {
      const actor = this.#actor?.character.id === rider ? this.#actor : await this.#load(rider);
      if (request !== this.#request) return;
      this.#actor = actor;
      actor.equip(gear);
      actor.ghost = !play;
      if (!play) return;
      this.#resumeAt = this.#wave.time;
      this.#wave.setTime(startTime);
      this.#renderer.fitWave(height, origin);
      this.#renderer.materialOrigin = material;
      this.#renderer.lens = this.#renderer.immersion = 0;
      this.#renderer.actors = [actor, this.#wake];
      this.#wake.clear();
      best.control({ angle: "Director", rate: 1, paused: false, seek: 0 });
      this.#elapsed = 1;
    } catch {
      if (request === this.#request) this.#emit({ type: "replayFailed", ghost: !play });
    }
  }

  command(action: ReplayAction, rider: Rider) {
    switch (action.type) {
      case "restore": {
        const { ride } = action;
        if (!this.active && validRide(ride) && beats(ride.score, ride.barrel, ride.take.start + ride.take.duration, this.#best?.ride)) {
          this.#best = new RidePlayback(ride, this.#motion);
          if (this.#ghost) void this.#prepare(false);
        }
        break;
      }
      case "ghost":
        this.#ghost = action.on;
        if (!this.active) {
          this.#hideGhost();
          if (action.on) void this.#prepare(false);
        }
        break;
      case "open":
        if (!this.active) void this.#prepare(true);
        break;
      case "close":
        ++this.#request;
        if (this.#resumeAt === undefined) return;
        this.#wave.setTime(this.#resumeAt);
        this.#resumeAt = undefined;
        this.#renderer.fitWave();
        this.#renderer.actors = [rider, this.#wake];
        if (this.#actor) this.#actor.ghost = true;
        this.#wake.clear();
        break;
      case "control":
        if (this.active) {
          this.#best?.control(action.settings);
          this.#elapsed = 1;
        }
        break;
    }
  }

  draw(target: GPUTextureView, aspect: number, dt: number) {
    const best = this.#best!;
    const { position, view, speed, sound } = best.frame(this.#actor!, this.#wave, this.#wake, dt, aspect);
    this.#renderer.render(target, view, { position, speed, radius: 1.9 }, this.#wave.time);
    if ((this.#elapsed += dt) >= 1 / 30 - 0.001) {
      this.#elapsed = 0;
      this.#emit({ type: "playhead", time: best.time, paused: best.settings.paused, sound, clip: !!best.settings.clip });
    }
  }
}
