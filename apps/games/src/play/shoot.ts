/** Draws single frames to images and measures them. Used by scripts/shoot.ts. */
import { openGpu, type Gpu } from "@haffi/engine/gpu/device";
import { normalize, qAxis } from "@haffi/engine/math";
import { QUALITY, Renderer, type View } from "@haffi/engine/renderer";
import { CAST } from "@haffi/engine/rider/cast";
import { standOnBoard, Tail } from "@haffi/engine/rider/ride";
import { Rider } from "@haffi/engine/rider/rider";
import { measureParity } from "@haffi/engine/surface/parity";
import { BREAKS, emeraldBay, waveFor, lookFor, fixedView, type ViewName } from "../surf/location.ts";
import { Game, loadRider } from "./game.ts";
import type { FromWorker, ShotOptions } from "./messages.ts";

type Answer<T extends FromWorker["type"]> = Extract<FromWorker, { type: T }>;

let gpu: Gpu | undefined;
const errors: string[] = [];
const device = async () => {
  if (gpu) return gpu;
  gpu = await openGpu();
  gpu.device.addEventListener("uncapturederror", (e) => errors.push((e as GPUUncapturedErrorEvent).error.message));
  return gpu;
};
type Frame = { renderer: Renderer; draw: (target: GPUTextureView) => void };

const studio = async (gpu: Gpu, o: ShotOptions): Promise<Frame> => {
  const quality = { ...QUALITY[o.quality ?? "high"], maxScale: o.scale ?? 1 };
  const renderer = await Renderer.create(gpu, { quality, look: { ...emeraldBay, sun: normalize([0.62, 0.5, 0.66]) }, output: "rgba8unorm" });
  const id = o.rider ?? "woman";
  const rider = await Rider.create(renderer.context, CAST[id], await loadRider(id));
  rider.equip(o.gear);
  renderer.actors.push(rider);
  const { crouch = 0.4, lean = 0, side = 1, bind } = o.stance ?? {};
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
  for (let t = 0; t < o.time; t += dt) {
    const [, steer, pace, press] = script.find(([until]) => t < until) ?? [0, 0, 0];
    game.controls = { steer, pace, press: !!press };
    if (paddleAt !== undefined && t >= paddleAt) {
      game.paddle();
      paddleAt = undefined;
    }
    game.advance(dt);
    game.settle(aspect, dt);
  }
  return { renderer: game.renderer, draw: (target) => game.draw(target, aspect, 0) };
};

export const shoot = async (o: ShotOptions): Promise<Answer<"shot">> => {
  const gpu = await device();
  if (o.poses) {
    const blob = await (await import("./poses.ts")).poseSheet(gpu, o.poses);
    return { type: "shot", blob, gpuMs: 0, passMs: [], loadMs: 0, errors: errors.splice(0) };
  }
  const { device: d } = gpu;
  const { width, height } = o;
  const started = performance.now();
  const { renderer, draw } = await (o.ride ? ride(gpu, o, o.ride) : o.turntable !== undefined ? studio(gpu, o) : sea(gpu, o));
  await d.queue.onSubmittedWorkDone();
  const loadMs = performance.now() - started;
  renderer.resize(width, height);
  const target = d.createTexture({
    size: [width, height], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  });
  for (let i = 0; i < (o.frames ?? 1); i++) {
    draw(target.createView());
    await d.queue.onSubmittedWorkDone();
    await new Promise((done) => setTimeout(done, 0));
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
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return { type: "shot", blob, gpuMs: renderer.gpuMs, passMs: renderer.passMs, loadMs, errors: errors.splice(0) };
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
