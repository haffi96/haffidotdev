/** Draws single frames to images and measures them. Used by scripts/shoot.ts. */
import { openGpu, type Gpu } from "@haffi/engine/gpu/device";
import { add, normalize, qAxis, qRotate, type Vec3 } from "@haffi/engine/math";
import { QUALITY, Renderer, type View } from "@haffi/engine/renderer";
import { CAST } from "@haffi/engine/rider/cast";
import { standOnBoard, Tail } from "@haffi/engine/rider/ride";
import { Rider } from "@haffi/engine/rider/rider";
import { measureParity } from "@haffi/engine/surface/parity";
import { BREAKS, emeraldBay, waveFor, lookFor, fixedView, type ViewName } from "../surf/location.ts";
import { createCoast } from "../surf/coast.ts";
import { loadModel } from "@haffi/engine/rider/mesh";
import { Game } from "./game.ts";
import type { FromWorker, ShotOptions } from "./messages.ts";

type Answer<T extends FromWorker["type"]> = Extract<FromWorker, { type: T }>;

let gpu: Gpu | undefined;
const errors: string[] = [];
const device = async () => {
  if (gpu) return gpu;
  gpu = await openGpu();
  gpu.device.addEventListener("uncapturederror", (e) => errors.push((e as GPUUncapturedErrorEvent).error.message));
  // A broken shader otherwise reports only that its pipeline failed.
  const { device: d } = gpu;
  const compile = d.createShaderModule.bind(d);
  d.createShaderModule = (descriptor) => {
    const module = compile(descriptor);
    void module.getCompilationInfo().then(({ messages }) => messages.filter((m) => m.type === "error").forEach((m) =>
      console.error(`${descriptor.label} ${m.lineNum}: ${m.message}\n${descriptor.code.split("\n")[m.lineNum - 1]}`)));
    return module;
  };
  return gpu;
};
type Frame = { renderer: Renderer; draw: (target: GPUTextureView) => void; /** Plays on by this many seconds. */ advance?: (dt: number) => void };

const studio = async (gpu: Gpu, o: ShotOptions): Promise<Frame> => {
  const quality = { ...QUALITY[o.quality ?? "high"], maxScale: o.scale ?? 1 };
  const renderer = await Renderer.create(gpu, { quality, look: { ...emeraldBay, sun: normalize([0.62, 0.5, 0.66]) }, output: "rgba8unorm" });
  const id = o.rider ?? "woman";
  const rider = await Rider.create(renderer.context, CAST[id], await loadModel(o.outfit ? `${id}-${o.outfit}` : id));
  rider.equip(o.gear);
  renderer.actors.push(rider);
  const { crouch = 0.4, lean = 0, side = 1, bind, smile = 0.12 } = o.stance ?? {};
  rider.mood.smile = smile;
  const angle = ((o.turntable ?? 0) * Math.PI) / 180;
  const rotation = qAxis([0, 1, 0], angle);
  rider.board = { position: [0, bind ? -0.1 : 0, 0], rotation };
  if (!bind) {
    standOnBoard(rider.pose, {
      board: [0, 0, 0], boardRotation: rotation, up: [0, 1, 0], side, crouch, lean, trail: undefined, time: o.time,
      look: [Math.sin(angle) * 9, 1, Math.cos(angle) * 9],
    });
    const tail = new Tail();
    for (let i = 0; i < 90; i++) tail.update(rider.pose, [0, 0, 0], 1 / 60);
  }
  const view = o.camera ?? { eye: [0, 1.15, 4.2], target: [0, 0.9, 0], fov: 0.5 };
  return { renderer, draw: (target) => renderer.render(target, view, { position: [0, 0.8, 0], speed: 0, radius: 1.5 }, o.time) };
};

const sea = async (gpu: Gpu, o: ShotOptions): Promise<Frame> => {
  const wave = waveFor(o.breakName ?? "bay");
  wave.setTime(o.time);
  const quality = { ...QUALITY[o.quality ?? "high"], maxScale: o.scale ?? 1 };
  const renderer = await Renderer.create(gpu, { quality, look: lookFor(o.breakName ?? "bay"), wave, output: "rgba8unorm" });
  renderer.scenery = await createCoast(renderer.context, o.breakName ?? "bay");
  const { front } = wave;
  const view: View = o.camera
    ? { ...o.camera, eye: [o.camera.eye[0] + front, o.camera.eye[1], o.camera.eye[2]], target: [o.camera.target[0] + front, o.camera.target[1], o.camera.target[2]] }
    : fixedView((o.view ?? "front") as ViewName, front);
  return { renderer, draw: (target) => renderer.render(target, view, { position: [front, 1, 4], speed: 0, radius: 3 }, o.time) };
};

const ride = async (gpu: Gpu, o: ShotOptions, { camera, script, ocean, paddleAt }: NonNullable<ShotOptions["ride"]>): Promise<Frame> => {
  const game = await Game.build(gpu, "rgba8unorm", { breakName: o.breakName, rider: o.rider ?? "woman", gear: o.gear, quality: o.quality ?? "high", scale: o.scale ?? 1, emit: () => {} });
  if (ocean) game.play(true, true);
  else game.playing = true;
  game.camera(camera);
  const dt = 1 / 60;
  const aspect = o.width / o.height;
  let t = 0;
  const advance = () => {
    const [, steer, pace, press] = script.find(([until]) => t < until) ?? [0, 0, 0];
    game.controls = { steer, pace, press: !!press };
    if (paddleAt !== undefined && t >= paddleAt) {
      game.paddle();
      paddleAt = undefined;
    }
    game.advance(dt);
    game.settle(aspect, dt);
    t += dt;
  };
  while (t < o.time) advance();
  return { renderer: game.renderer, advance, draw: (target) => game.draw(target, aspect, 0) };
};

const paddle = async (gpu: Gpu, o: ShotOptions, { from = 0, menu = false, close = false, first = false }: NonNullable<ShotOptions["kayak"]>): Promise<Frame> => {
  const [{ Kayak }, { pilot }, { Chase, orbit }, { createRiver, riverLook }, { createBoat }, { Eyes }] = await Promise.all([
    import("../kayak/physics.ts"), import("../kayak/pilot.ts"), import("../kayak/camera.ts"), import("../kayak/river.ts"), import("../kayak/boat.ts"), import("../kayak/eyes.ts"),
  ]);
  const quality = { ...QUALITY[o.quality ?? "high"], maxScale: o.scale ?? 1 };
  const renderer = await Renderer.create(gpu, { quality, look: riverLook, output: "rgba8unorm" });
  const [river, boat] = await Promise.all([createRiver(renderer.context), createBoat(renderer.context, o.rider ?? "woman")]);
  renderer.actors = [river, boat];
  const kayak = new Kayak();
  const chase = new Chase(), eyes = new Eyes();
  boat.inside(first);
  const aspect = o.width / o.height;
  let clock = 0;
  const advance = (dt: number) => {
    if (!menu) kayak.step(dt, pilot(kayak.frame()));
    clock += dt;
    // The wake needs the last few seconds of the run behind it.
    if (clock > from + o.time - 4) {
      river.update(kayak.frame());
      chase.view(kayak.frame(), aspect, false);
      if (first) { boat.update(kayak.frame()); eyes.view(kayak.frame(), boat.pose, aspect); }
    }
  };
  while (clock < from + o.time) advance(1 / 60);
  return { renderer, advance, draw(target) {
    const s = kayak.frame();
    boat.update(s);
    river.update(s);
    const beside = (v: Vec3) => add(s.position, qRotate(s.rotation, v));
    const view = o.camera && close ? { ...o.camera, eye: beside(o.camera.eye), target: beside(o.camera.target) } : o.camera ?? (menu ? orbit(s, aspect, false, clock) : first ? eyes.view(s, boat.pose, aspect) : chase.view(s, aspect, false));
    renderer.mirror = river.look(view.eye, view.target);
    renderer.render(target, view, { position: s.position, radius: 2.4, speed: s.speed }, s.elapsed);
  } };
};

const snow = async (gpu: Gpu, o: ShotOptions, { from = 0, menu = false, close = false, first = false }: NonNullable<ShotOptions["snow"]>): Promise<Frame> => {
  const [{ Snowboard }, { pilot }, { Chase, orbit }, { createMountain, snowLook }, { snowboarder }, { STANCES }, { Motions }, { posing }, { Eyes }] = await Promise.all([
    import("../snow/physics.ts"), import("../snow/pilot.ts"), import("../snow/camera.ts"), import("../snow/scene.ts"), import("../snow/rider.ts"), import("../snow/stance.ts"), import("@haffi/engine/rider/motion"), import("../snow/menu.ts"), import("../snow/eyes.ts"),
  ]);
  const quality = { ...QUALITY[o.quality ?? "high"], maxScale: o.scale ?? 1 }, id = o.rider ?? "woman";
  const renderer = await Renderer.create(gpu, { quality, look: snowLook, output: "rgba8unorm" });
  const [mountain, rider] = await Promise.all([createMountain(renderer.context), Motions.load("/motion/snowboard.bin").then((m) => snowboarder(renderer.context, id, m))]);
  renderer.actors = [mountain, rider];
  const board = new Snowboard(STANCES[id]), chase = new Chase(), eyes = new Eyes(), aspect = o.width / o.height;
  rider.inside(first, aspect);
  let clock = 0;
  const now = () => (menu ? posing(board.frame(), clock) : board.frame());
  const advance = (dt: number) => {
    const keys = pilot(board.frame());
    if (!menu) board.step(dt, () => keys);
    clock += dt;
    // Tracks, spray and springs need the last few seconds behind them.
    if (clock > from + o.time - 4) { const s = now(); rider.update(s); mountain.update(s, rider); chase.view(s, aspect, false); if (first) eyes.view(s, rider.pose, aspect); }
  };
  while (clock < from + o.time) advance(1 / 60);
  return { renderer, advance, draw(target) {
    const s = now();
    rider.update(s);
    const turn = qAxis([0, 1, 0], Math.atan2(s.velocity[0], s.velocity[2])), beside = (v: Vec3) => add(s.position, qRotate(turn, v));
    const view = o.camera && close ? { ...o.camera, eye: beside(o.camera.eye), target: beside(o.camera.target) } : o.camera ?? (menu ? orbit(s, aspect, false, clock) : first ? eyes.view(s, rider.pose, aspect) : chase.view(s, aspect, false));
    mountain.look(s, view.eye, view.target);
    renderer.render(target, view, { position: add(s.position, [0, 0.7, 0]), radius: 2.2, speed: s.speed }, s.elapsed);
  } };
};

const stage = async (o: ShotOptions): Promise<Frame & { loadMs: number }> => {
  const gpu = await device();
  const started = performance.now();
  const frame = await (o.snow ? snow(gpu, o, o.snow) : o.kayak ? paddle(gpu, o, o.kayak) : o.ride ? ride(gpu, o, o.ride) : o.turntable !== undefined ? studio(gpu, o) : sea(gpu, o));
  await gpu.device.queue.onSubmittedWorkDone();
  frame.renderer.resize(o.width, o.height);
  return { ...frame, loadMs: performance.now() - started };
};

const picture = async ({ renderer, draw, advance, loadMs }: Frame & { loadMs: number }, { width, height, frames = 1, runFrames }: ShotOptions, type: string): Promise<Answer<"shot">> => {
  const { device: d } = await device();
  const target = d.createTexture({
    size: [width, height], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  });
  let run: Answer<"shot">["run"];
  const view = target.createView();
  if (runFrames !== undefined) {
    if (!advance || !Number.isSafeInteger(runFrames) || runFrames < 1) throw new Error("runFrames requires a ride or kayak and a positive frame count.");
    const times: number[] = [];
    renderer.onGpuTime = (ms) => times.push(ms);
    // Allow two submissions in flight. Waiting after every frame serializes CPU and GPU.
    const start = performance.now();
    let previous = Promise.resolve();
    for (let i = 0; i < runFrames; i++) {
      if (i) advance(1 / 60);
      draw(view);
      const submitted = d.queue.onSubmittedWorkDone();
      await previous;
      previous = submitted;
    }
    await previous;
    const fps = 1000 * runFrames / (performance.now() - start);
    renderer.onGpuTime = undefined;
    times.sort((a, b) => a - b);
    run = { frames: runFrames, fps, gpuSamples: times.length,
      meanGpuMs: times.length ? times.reduce((a, b) => a + b, 0) / times.length : undefined,
      p95GpuMs: times[Math.ceil(times.length * 0.95) - 1] };
  } else {
    for (let i = 0; i < frames; i++) {
      draw(view);
      await d.queue.onSubmittedWorkDone();
      if (frames > 1) await new Promise((done) => setTimeout(done, 0));
    }
  }
  const stride = Math.ceil((width * 4) / 256) * 256;
  const buffer = d.createBuffer({ size: stride * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const encoder = d.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture: target }, { buffer, bytesPerRow: stride }, [width, height]);
  d.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const source = new Uint8Array(buffer.getMappedRange());
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) pixels.set(source.subarray(y * stride, y * stride + width * 4), y * width * 4);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  buffer.destroy();
  target.destroy();
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
  const blob = await canvas.convertToBlob({ type, quality: 0.94 });
  return { type: "shot", blob, run, gpuMs: renderer.gpuMs, passMs: renderer.passMs, loadMs, errors: errors.splice(0) };
};

export const shoot = async (o: ShotOptions): Promise<Answer<"shot">> => {
  if (o.poses) {
    const blob = await (await import("./poses.ts")).poseSheet(await device(), o.poses);
    return { type: "shot", blob, gpuMs: 0, passMs: [], loadMs: 0, errors: errors.splice(0) };
  }
  return picture(await stage(o), o, "image/png");
};

let reel: { frame: Awaited<ReturnType<typeof stage>>; options: ShotOptions } | undefined;
/** Options set a scene up. Every call after that plays on by one frame at 60 a second. */
export const film = async (options?: ShotOptions) => {
  if (options) reel = { frame: await stage(options), options };
  else reel?.frame.advance?.(1 / 60);
  if (!reel) throw new Error("Nothing to film.");
  return picture(reel.frame, reel.options, "image/jpeg");
};

export const parity = async (): Promise<Answer<"parity">> => {
  const results = [];
  for (const breakName of BREAKS) {
    const wave = waveFor(breakName);
    for (const time of [3, 60, 600]) {
      wave.setTime(time);
      results.push({ breakName, time, ...(await measureParity(await device(), wave)) });
    }
  }
  return { type: "parity", results };
};
