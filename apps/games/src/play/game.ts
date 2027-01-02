/** The surf session: one wave, one rider, one loop. Runs in a worker, or on the page where that is not possible. */
import { openGpu, type Gpu } from "@haffi/engine/gpu/device";
import { clamp, lerp, mad, mix3, smoothstep } from "@haffi/engine/math";
import { QUALITY, Renderer } from "@haffi/engine/renderer";
import { STEP } from "@haffi/engine/sim/board";
import { CAST, type RiderId } from "@haffi/engine/rider/cast";
import { loadModel } from "@haffi/engine/rider/mesh";
import type { Gear } from "@haffi/engine/rider/gear";
import { Reel } from "./reel.ts";
import type { ReplayAction } from "../surf/replay.ts";
import { previewKit } from "@haffi/engine/rider/preview";
import { Rider } from "@haffi/engine/rider/rider";
import { Wake } from "@haffi/engine/rider/wake";
import { paddleOnBoard, popUp } from "@haffi/engine/rider/ride";
import { Pose } from "@haffi/engine/rider/skeleton";
import { catchView, FACE, FOLLOW, PLANT, STAND, STEER } from "../surf/takeoff.ts";
import { PaddleBack } from "../surf/paddleBack.ts";
import { Ocean } from "../surf/ocean.ts";
import { FollowCamera, type CameraName } from "../surf/camera.ts";
import { Eyes } from "../surf/eyes.ts";
import { Coach } from "../surf/coach.ts";
import { createCoast } from "../surf/coast.ts";
import { lookFor, waveFor } from "../surf/location.ts";
import { EMPTY_SCORE, SurfScore } from "../surf/score.ts";
import { Moves } from "../surf/moves.ts";
import { soundFrame } from "../surf/sound.ts";
import { HANDS_OFF, Surfer, type Controls } from "../surf/surfer.ts";
import type { GameEvent, GameOptions, Stats } from "./messages.ts";

/** Rides with no one at the controls: long lines, a few turns, then back into the barrel. */
export const demo = (t: number, line: { phase: number }): Controls => {
  const beat = t % 16;
  const steer = beat > 9 && beat < 14 ? Math.sin((beat - 9) * 2.5) * 0.8 : 0;
  const goal = beat < 8 ? 1.15 : beat < 14 ? 0.1 : 0.5;
  return { steer, pace: clamp((line.phase - goal) * 2, -1, 1), press: false };
};

/** Seconds a wipeout plays before the next wave. */
const FALL = 2.4;
const SUBMERGE = 0.46;

export class Game {
  controls: Controls = HANDS_OFF;
  /** Whether the player has taken over from the demo. */
  playing = false;
  paused = false;
  fitting?: number;
  #studioTime = 0;
  sound = false;
  #heard = 0;
  readonly #emit: (event: GameEvent) => void;
  #screen: { canvas: OffscreenCanvas | HTMLCanvasElement; context: GPUCanvasContext } | undefined;
  readonly #renderer: Renderer;
  readonly #wave;
  readonly #surfer: Surfer;
  #ocean?: Ocean;
  #reportOcean = 0;
  #requested = false;
  #back?: PaddleBack;
  #wash = Infinity;
  #catchTime = Infinity;
  readonly #motion: boolean;
  #prone?: Pose;
  #releaseCatch = false;
  #moves = new Moves();
  #score = new SurfScore();
  #coach: Coach | undefined;
  readonly #camera: FollowCamera;
  readonly #eyes: Eyes;
  readonly #wake: Wake;
  #rider: Rider;
  readonly #reel: Reel;
  #choice = 0;
  #riders = new Map<RiderId, Promise<Rider>>();
  #last = 0;
  #frames: number[] = [];
  #refresh = 1000 / 60;
  #reported = 0;
  #cpu = 0;
  #stopped = false;

  private constructor(o: { renderer: Renderer; wave: ReturnType<typeof waveFor>; reducedMotion?: boolean; wake: Wake; id: RiderId; rider: Rider; emit: (event: GameEvent) => void }) {
    this.#renderer = o.renderer;
    this.#motion = !o.reducedMotion;
    this.#wave = o.wave;
    this.#wake = o.wake;
    this.#rider = o.rider;
    this.#emit = o.emit;
    this.#reel = new Reel(o.renderer, o.wave, o.wake, this.#motion,
      async (id) => Rider.create(o.renderer.context, CAST[id], await loadModel(id)), o.emit);
    this.#riders.set(o.id, Promise.resolve(o.rider));
    this.#surfer = new Surfer(o.wave);
    this.#camera = new FollowCamera(o.wave, o.reducedMotion);
    this.#eyes = new Eyes(o.wave, o.reducedMotion);
    this.#camera.cut("portrait");
    o.renderer.actors = [o.rider, o.wake];
  }

  static async create(canvas: OffscreenCanvas | HTMLCanvasElement, options: GameOptions & { emit: (event: GameEvent) => void }) {
    const gpu = await openGpu();
    const context = canvas.getContext("webgpu") as GPUCanvasContext | null;
    if (!context) throw new Error("This browser cannot draw WebGPU to this page.");
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device: gpu.device, format, alphaMode: "opaque" });
    gpu.device.addEventListener("uncapturederror", (e) => options.emit({ type: "error", message: (e as GPUUncapturedErrorEvent).error.message }));
    void gpu.device.lost.then((info) => info.reason !== "destroyed" && options.emit({ type: "lost", message: info.message }));
    const game = await Game.build(gpu, format, options);
    game.#screen = { canvas, context };
    return game;
  }

  /** Everything but the screen, so that single frames can also be drawn to an image. */
  static async build(gpu: Gpu, output: GPUTextureFormat, options: GameOptions & { scale?: number; emit: (event: GameEvent) => void }) {
    const wave = waveFor(options.breakName ?? "bay");
    wave.setTime(20);
    const quality = { ...QUALITY[options.quality], ...(options.scale && { maxScale: options.scale }) };
    const [renderer, model] = await Promise.all([
      Renderer.create(gpu, { quality, look: lookFor(options.breakName ?? "bay"), wave, output, reducedMotion: options.reducedMotion }), loadModel(options.rider),
    ]);
    const [rider, wake, coast] = await Promise.all([
      Rider.create(renderer.context, CAST[options.rider], model), Wake.create(renderer.context, wave), createCoast(renderer.context, options.breakName ?? "bay"),
    ]);
    renderer.scenery = coast;
    rider.equip(options.gear);
    return new Game({ renderer, wave, wake, id: options.rider, rider, emit: options.emit, reducedMotion: options.reducedMotion });
  }

  async choose(id: RiderId, gear?: Gear) {
    const choice = ++this.#choice;
    let rider = this.#riders.get(id);
    if (!rider) {
      rider = loadModel(id).then((model) => Rider.create(this.#renderer.context, CAST[id], model));
      this.#riders.set(id, rider);
    }
    try {
      const next = await rider;
      if (choice !== this.#choice || this.#stopped) return;
      next.equip(gear);
      this.#rider = next;
      this.#prone = undefined;
      if (!this.#reel.active) this.#renderer.actors = [next, this.#wake];
      this.#emit({ type: "riderReady", id, gear: next.gear });
    } catch {
      if (this.#riders.get(id) === rider) this.#riders.delete(id);
      if (choice !== this.#choice || this.#stopped) return;
      this.#emit({ type: "riderFailed", id: this.#rider.character.id as RiderId, gear: this.#rider.gear,
        message: "Could not load that rider. Check your connection and try again." });
    }
  }

  replay(action: ReplayAction) {
    if (!this.playing || action.type === "restore" || action.type === "ghost") this.#reel.command(action, this.#rider);
  }

  resize(width: number, height: number) {
    if (this.#screen) Object.assign(this.#screen.canvas, { width, height });
    this.#renderer.resize(width, height);
  }
  camera(name: CameraName) {
    this.#camera.cut(name);
    this.#eyes.cut();
  }
  /** Starts the lessons from the beginning, or ends them. */
  teach(on: boolean) {
    this.#coach = on ? new Coach() : undefined;
  }
  play(on: boolean, ocean = false) {
    if (this.playing) this.#reel.finish();
    if (this.#ocean) this.#renderer.fitWave();
    this.#ocean = undefined;
    this.#requested = false;
    this.#back = undefined;
    this.#wash = Infinity;
    this.#renderer.ocean = undefined;
    this.#releaseCatch = false;
    this.#catchTime = Infinity;
    this.#renderer.entry = undefined;
    this.playing = on;
    this.controls = HANDS_OFF;
    this.#eyes.cut();
    if (on && ocean) this.#startPaddling(this.#openOcean());
    else this.#restart(on ? "chase" : "portrait");
  }

  paddle() {
    if (!this.playing || this.#renderer.ocean || this.#requested) return;
    this.#reel.finish();
    this.#requested = true;
    this.#coach = undefined;
    this.#emit({ type: "returning" });
  }

  #openOcean() {
    const { height, celerity } = this.#wave.options;
    return this.#ocean ??= new Ocean(height, celerity);
  }

  #startPaddling(ocean: Ocean) {
    this.#renderer.ocean = ocean.sea;
    this.#coach = undefined;
    this.#catchTime = Infinity;
    this.#renderer.entry = undefined;
    this.#releaseCatch = this.controls.press;
    this.#restart();
    this.#back = undefined;
    this.#requested = false;
    this.#reportOcean = 0.08;
    this.#emit({ type: "ocean", frame: ocean.frame });
  }

  #restart(camera?: CameraName) {
    this.#moves = new Moves();
    this.#score = new SurfScore();
    this.#emit({ type: "score", score: EMPTY_SCORE });
    this.#surfer.restart();
    this.#wake.clear(!!this.#ocean?.riding || !!this.#back);
    this.#camera.cut(camera);
  }

  start() {
    const loop = (now: number) => {
      if (this.#stopped || !this.#screen) return;
      const { canvas, context } = this.#screen;
      requestAnimationFrame(loop);
      const gap = this.#last ? now - this.#last : 16;
      this.#last = now;
      if (this.paused) return;
      const began = performance.now();
      if (this.fitting === undefined && !this.#reel.active) this.advance(Math.min(gap, 50) / 1000);
      this.draw(context.getCurrentTexture().createView(), canvas.width / canvas.height, Math.min(gap, 50) / 1000);
      // Smooth between snapshots on the audio clock. Sampling after pose
      // includes the actual hand contact and keeps worker traffic bounded.
      if (this.playing && this.sound && now - this.#heard >= 1000 / 30 - 1) {
        this.#heard = now;
        this.#emit({ type: "sound", frame: this.#soundFrame() });
      }
      this.#cpu += (performance.now() - began - this.#cpu) * 0.05;
      if (gap < 250) this.#frames.push(gap);
      if (now - this.#reported > 500) this.#report(now);
    };
    requestAnimationFrame(loop);
  }

  #soundFrame() {
    const ocean = this.#ocean;
    if (ocean && this.#renderer.ocean) {
      const paddle = ocean.sound();
      paddle.cover = this.#renderer.immersion;
      return paddle;
    }
    const ride = soundFrame(this.#surfer);
    if (!ocean || (!this.#back && this.#catchTime >= FACE)) return ride;
    const paddle = ocean.sound(this.#back ? 0 : this.#catchTime);
    const t = this.#back?.face ?? smoothstep(0, FACE, this.#catchTime);
    ride.speed = lerp(paddle.speed, ride.speed, t);
    ride.pan = lerp(paddle.pan, ride.pan, t);
    ride.rail *= t;
    ride.cover *= t;
    ride.pump *= t;
    ride.hand = lerp(paddle.hand, ride.hand, this.#back?.brace ?? smoothstep(0, PLANT, this.#catchTime));
    return ride;
  }

  get speed() {
    const ocean = this.#ocean;
    if (!ocean) return this.#surfer.board.speed;
    if (this.#renderer.ocean) return ocean.speed;
    return lerp(ocean.speed, this.#surfer.board.speed, this.#back?.face ?? smoothstep(0, FACE, this.#catchTime));
  }

  stop() {
    this.#stopped = true;
    // Each on-screen session owns its device. Release it when switching breaks.
    if (this.#screen) {
      this.#screen.context.unconfigure();
      this.#renderer.gpu.device.destroy();
    }
  }

  /** Moves the world on by `dt` seconds. */
  advance(dt: number) {
    const steps = Math.max(1, Math.ceil(dt / STEP - 1e-6));
    const wave = this.#wave;
    for (let i = 0; i < steps; i++) {
      wave.setTime(wave.time + dt / steps);
      this.#wash += dt / steps;
      const s = this.#surfer;
      // A request during takeoff or an aerial waits for the feet to land.
      if (this.#requested && !this.#back && s.board.manned && s.board.afloat && this.#catchTime >= STAND) {
        const sea = this.#openOcean();
        this.#back = new PaddleBack(sea, s, this.#catchTime);
      }
      const ocean = this.#ocean;
      if (ocean && this.#back) {
        this.#back.step(dt / steps, ocean, s);
        if (this.#back.done) this.#startPaddling(ocean);
        continue;
      }
      if (!this.controls.press) this.#releaseCatch = false;
      const input = this.#requested || this.#catchTime < STEER ? HANDS_OFF : this.#releaseCatch ? { ...this.controls, press: false } : this.controls;
      if (ocean) {
        const caught = ocean.step(dt / steps, input);
        if (!ocean.riding) {
          if ((this.#reportOcean -= dt / steps) <= 0) {
            this.#emit({ type: "ocean", frame: ocean.frame });
            this.#reportOcean = 0.08;
          }
          continue;
        }
        if (caught) {
          this.#renderer.ocean = undefined;
          // Board starts one tenth of a phase ahead of the curl.
          const spacing = wave.options.phaseLength / wave.options.height;
          this.#renderer.fitWave(caught.height, ocean.x - 0.1 * spacing * caught.height);
          this.#restart();
          this.#releaseCatch = true;
          this.#catchTime = 0;
          // Keep the water texture under the tail continuous when entering the moving frame.
          this.#renderer.materialOrigin = ocean.z - this.#surfer.board.contact.material;
          this.#emit({ type: "ocean", frame: ocean.frame });
          continue;
        }
        this.#catchTime += dt / steps;
      }
      const covered = this.#surfer.covered;
      this.#surfer.step(dt / steps, this.playing ? input : demo(wave.time - 20, this.#surfer.line));
      if (this.playing && !covered && this.#surfer.board.manned && this.#surfer.covered) this.#emit({ type: "barrelEntered" });
      const moves = this.#moves.watch(this.#surfer, dt / steps);
      if (this.playing) {
        for (const move of moves) this.#emit({ type: "move", move });
        const score = this.#score.step(moves, this.#surfer, dt / steps, input);
        if (score) {
          this.#reel.recorder.score = score.total;
          this.#emit({ type: "score", score });
        }
      }
      const cue = this.playing && this.#coach?.watch(this.#surfer, this.controls, moves, dt / steps);
      if (cue) this.#emit({ type: "lesson", cue });
    }
    const lost = this.#surfer.lost;
    if (lost === undefined) return;
    if (this.#ocean || this.#requested) {
      if (!this.#requested && lost >= FALL - SUBMERGE) this.paddle();
      if (!this.#requested) return;
      // Hide the remount at the deepest part of the wash.
      if (this.#wash > 1) this.#wash = 0;
      if (this.#wash < SUBMERGE) return;
      this.#emit({ type: "ride", barrel: this.#surfer.barrel, over: true });
      const ocean = this.#openOcean();
      ocean.paddle(this.#surfer.board.position);
      // Resurface with a little headway and one recovery stroke.
      ocean.effort = 1;
      ocean.speed = 3;
      ocean.stroke = -1.2;
      this.#startPaddling(ocean);
      this.#eyes.cut();
    } else {
      // Cover the quick ride reset with the same wash as the paddle remount.
      if (lost >= FALL - SUBMERGE && this.#wash > 1) this.#wash = 0;
      if (lost <= FALL) return;
      if (this.playing) this.#reel.finish();
      this.#emit({ type: "ride", barrel: this.#surfer.barrel, over: true });
      this.#restart();
      this.#eyes.cut();
    }
  }

  /** Poses the rider and moves the camera, without drawing. */
  settle(aspect: number, dt: number) {
    const first = this.#rider.firstPerson = this.#camera.name === "first";
    if (this.#renderer.ocean) {
      const ocean = this.#ocean!;
      const outside = ocean.pose(this.#rider, this.#wake, aspect, dt, first ? this.#eyes.heading(ocean.heading) : undefined);
      const view = first ? this.#eyes.paddle(this.#rider, ocean, this.#wave.time, aspect) : outside;
      if (this.#motion && this.#wash < 1.46) {
        // The rider's own eyes are out before the water clears, or they would see its underside.
        view.eye[1] -= first ? 0.7 * (1 - smoothstep(SUBMERGE, 1, this.#wash)) : 2.4 * (1 - smoothstep(SUBMERGE, 1.46, this.#wash));
      }
      return view;
    }
    const { board: sim } = this.#surfer;
    const ocean = this.#ocean;
    const back = this.#back;
    const elapsed = this.#catchTime;
    const glide = ocean && (back || elapsed < FACE) ? ocean.deck(back ? 0 : elapsed, first ? this.#eyes.heading(ocean.heading) : undefined) : undefined;
    const weight = back?.face ?? smoothstep(0, FACE, elapsed);
    this.#surfer.pose(this.#rider, this.#wake, dt, glide && {
      height: glide.position[1], rotation: glide.rotation, weight,
    });
    const { board, pose, light } = this.#rider;
    this.#renderer.entry = ocean && glide ? {
      sea: ocean.sea, weight, dx: glide.position[0] - board.position[0],
      z: glide.position[2], u: sim.contact.u, localZ: board.position[2],
    } : undefined;
    if (glide && ocean && sim.manned) {
      this.#wake.paddle(mad(glide.position, glide.nose, -0.75), ocean.speed, dt);
    }
    const standing = !ocean ? 1 : back?.standing ?? clamp(elapsed / STAND, 0, 1);
    const see = () => first ? this.#eyes.ride(this.#rider, this.#surfer, aspect, standing, weight) : this.#camera.view(this.#surfer, aspect, dt);
    if (!ocean || (!back && elapsed >= FOLLOW) || !sim.manned) return see();
    if (back || elapsed < STAND) {
      const prone = this.#prone ??= new Pose(pose.skeleton, pose.style);
      const brace = back?.brace ?? smoothstep(0, PLANT, elapsed);
      const stroke = back ? ocean.stroke : ocean.stroke + elapsed * 6;
      paddleOnBoard(prone, board.position, board.rotation, stroke, ocean.effort * (1 - brace), brace);
      popUp(pose, prone, board.rotation, back?.standing ?? elapsed / STAND);
      light.sky = lerp(1, light.sky, weight);
      light.sun = lerp(0.62, light.sun, weight);
      light.wet = lerp(1, light.wet, weight);
    }
    const view = see();
    return first ? view : catchView(ocean, board.position, view, aspect, back?.follow ?? elapsed, !this.#motion);
  }

  draw(target: GPUTextureView, aspect: number, dt: number) {
    const s = this.#surfer;
    if (this.fitting !== undefined) {
      if (this.#motion) this.#studioTime += dt;
      this.#rider.firstPerson = false;
      const view = previewKit(this.#rider, this.fitting, this.#studioTime, aspect);
      return this.#renderer.render(target, view, { position: view.target, speed: 0, radius: 1.55 }, this.#studioTime, this.#rider);
    }
    if (this.#reel.active) return this.#reel.draw(target, aspect, dt);
    const view = this.settle(aspect, dt);
    if (this.playing && !this.#renderer.ocean && !this.#requested && this.#catchTime >= FACE) {
      this.#reel.capture(this.#rider, s);
    }
    if (this.#rider.firstPerson) this.#eyes.swap(this.#rider);
    const wash = smoothstep(0, SUBMERGE - 0.06, this.#wash) * (1 - smoothstep(SUBMERGE + 0.06, 1.12, this.#wash));
    const { firstPerson } = this.#rider;
    this.#renderer.immersion = firstPerson ? Math.max(wash, 0.86 * this.#eyes.under) : wash;
    this.#renderer.lens = Math.max(firstPerson ? this.#eyes.lens : this.#camera.lens, this.#motion ? wash * 0.7 : 0);
    const standing = this.#back?.standing ?? smoothstep(0, STAND, this.#catchTime);
    const position = this.#renderer.ocean ? this.#rider.board.position : mix3(this.#rider.board.position, s.focus.position, standing);
    // The shore keeps its distance, however far the player paddles.
    this.#renderer.sceneryAt = [0, this.#renderer.ocean ? this.#ocean!.z - 4 : 0];
    this.#renderer.render(target, view, { position, speed: this.speed, radius: 1.9 }, this.#wave.time);
    if (this.#rider.firstPerson) this.#eyes.swap(this.#rider);
  }

  get renderer() {
    return this.#renderer;
  }
  get surfer() {
    return this.#surfer;
  }

  #report(now: number) {
    this.#reported = now;
    const sorted = [...this.#frames].sort((a, b) => a - b);
    this.#frames.length = 0;
    if (sorted.length < 5) return;
    const middle = sorted[sorted.length >> 1]!;
    // The shortest steady gap between frames is what the screen can do.
    this.#refresh = Math.min(this.#refresh, Math.max(1000 / 165, sorted[Math.floor(sorted.length * 0.2)]!));
    const r = this.#renderer;
    // Leave room in every frame for the browser itself.
    r.adapt(this.#refresh > 12 ? 11 : 7);
    r.adaptToFrames(middle, this.#refresh);
    const stats: Stats = {
      fps: 1000 / (sorted.reduce((a, b) => a + b, 0) / sorted.length),
      slowest: sorted[Math.floor(sorted.length * 0.95)]!,
      gpu: r.gpuMs, passes: r.passMs, cpu: this.#cpu, scale: r.scale, ...r.size, quality: r.quality.name,
      barrel: this.#surfer.barrel, covered: this.#surfer.covered, speed: this.speed,
    };
    this.#emit({ type: "stats", stats });
  }
}
