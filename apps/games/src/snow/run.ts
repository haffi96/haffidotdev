import { openGpu } from "@haffi/engine/gpu/device";
import { QUALITY, Renderer } from "@haffi/engine/renderer";
import type { RiderId } from "@haffi/engine/rider/cast";
import { Motions } from "@haffi/engine/rider/motion";
import { add } from "@haffi/engine/math";
import { Chase, orbit } from "./camera.ts";
import { Eyes } from "./eyes.ts";
import { posing } from "./menu.ts";
import { HANDS_OFF, Snowboard, type SnowFrame, type SnowInput } from "./physics.ts";
import { snowboarder, type Snowboarder } from "./rider.ts";
import { createMountain, snowLook } from "./scene.ts";
import type { Mode, Notify, Session, Setup } from "./session.ts";
import { STANCES } from "./stance.ts";
import { Playback, Tape, type Run } from "./tape.ts";

export async function start(canvas: OffscreenCanvas | HTMLCanvasElement, setup: Setup, notify: Notify): Promise<Session> {
  const gpu = await openGpu();
  const ctx = canvas.getContext("webgpu") as GPUCanvasContext | null;
  if (!ctx) { gpu.device.destroy(); throw new Error("WebGPU canvas unavailable"); }
  let stopped = false;
  const stop = () => { stopped = true; ctx.unconfigure(); gpu.device.destroy(); };
  const failed = (err: unknown) => {
    if (!stopped) { stop(); notify({ type: "failed", message: String(err) }); }
  };
  gpu.device.onuncapturederror = e => failed((e as GPUUncapturedErrorEvent).error.message);
  void gpu.device.lost.then(info => { if (info.reason !== "destroyed") failed(info.message); });
  const output = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device: gpu.device, format: output });
  const renderer = await Renderer.create(gpu, { look: snowLook, output, reducedMotion: setup.reduced, quality: setup.mobile ? QUALITY.medium : QUALITY.high });
  const motions = Motions.load("/motion/snowboard.bin");
  const riders = new Map<string, Promise<Snowboarder>>();
  const load = (id: RiderId, ghost = false) => {
    const key = id + (ghost ? "-ghost" : "");
    if (!riders.has(key)) riders.set(key, motions.then(m => snowboarder(renderer.context, id, m, ghost)));
    return riders.get(key)!;
  };
  const [mountain, first] = await Promise.all([createMountain(renderer.context), load(setup.rider)]);
  let chosen = setup.rider, rider = first;
  let rival: Snowboarder | undefined, ghost: Playback | undefined, replay: Playback | undefined;
  let board = new Snowboard(STANCES[chosen]), tape = new Tape();
  const chase = new Chase(), eyes = new Eyes(setup.reduced);
  let seat = setup.seat, turned = false;
  let keys = HANDS_OFF, tap = false;
  let mode: Mode = "menu", paused = false, told = false;
  let previous = 0, lastReport = 0, adjusted = 0, clock = 0, generation = 0;
  const resize = (width: number, height: number) => {
    canvas.width = width;
    canvas.height = height;
    renderer.resize(width, height);
  };
  resize(setup.width, setup.height);
  const change = async (id: RiderId, next: Mode, record?: Run) => {
    const mine = ++generation;
    const [model, opponent] = await Promise.all([load(id), next === "race" && record ? load(record.rider, true) : undefined]);
    if (stopped || mine !== generation) return;
    rider = model;
    rival = opponent;
    ghost = opponent && record ? new Playback(record) : undefined;
    replay = next === "replay" && record ? new Playback(record) : undefined;
    mode = next;
    board = new Snowboard(STANCES[id]);
    tape = new Tape();
    mountain.clear();
    if (next === "menu") chosen = id;
    clock = previous = lastReport = 0;
    keys = HANDS_OFF;
    tap = paused = told = false;
    notify({ type: "ready", rider: chosen });
  };
  /** What is held during the next small step. A tap may begin and end between two pictures, and still counts for one. */
  const held = (): SnowInput => {
    const now = tap ? { ...keys, jump: true } : keys;
    tap = false;
    tape.add(board.ticks, now);
    return now;
  };
  const gaps: number[] = [];
  const draw = (now: number) => {
    if (stopped) return;
    requestAnimationFrame(draw);
    const gap = previous ? now - previous : 0;
    previous = now;
    // A held picture is only drawn again when it is seen from somewhere else.
    if (paused && !turned) return;
    const dt = paused ? 0 : Math.min(gap / 1000, 0.1);
    turned = false;
    clock += dt;
    let s: SnowFrame;
    if (mode === "menu") s = posing(board.frame(), setup.reduced ? 0 : clock);
    else if (replay) s = replay.at(clock);
    else { board.step(dt, held); s = board.frame(); }
    const aspect = canvas.width / canvas.height, within = seat === "first" && mode !== "menu";
    rider.inside(within && eyes.inside(s), aspect);
    rider.update(s);
    mountain.update(s, rider, setup.reduced);
    renderer.actors.length = 2;
    renderer.actors[0] = mountain;
    renderer.actors[1] = rider;
    if (rival && ghost && mode === "race" && s.elapsed < ghost.run.time) {
      const other = ghost.at(s.elapsed);
      rival.update(other);
      // Up close, a ghost would hide the rider, or the whole run from the rider's own eyes.
      if (Math.hypot(other.position[0] - s.position[0], other.position[2] - s.position[2]) > (within ? 2.4 : 0.7)) renderer.actors.push(rival);
    }
    const outside = mode === "menu" ? orbit(s, aspect, setup.reduced, clock) : chase.view(s, aspect, setup.reduced);
    const view = within ? eyes.view(s, rider.pose, aspect, outside) : outside;
    mountain.look(s, view.eye, view.target);
    renderer.render(ctx.getCurrentTexture().createView(), view, { position: add(s.position, [0, 0.7, 0]), radius: 2.2, speed: s.speed }, s.elapsed);
    if (gap > 0 && gap < 250) gaps.push(gap);
    if (now - adjusted > 500) {
      renderer.adapt(11);
      if (gaps.length >= 5 && !renderer.gpuMs) {
        gaps.sort((a, b) => a - b);
        renderer.adaptToFrames(gaps[gaps.length >> 1]!, 1000 / 60);
      }
      gaps.length = 0;
      adjusted = now;
    }
    if (told || paused || mode === "menu") return;
    // The ride out after the line is worth a moment before anything covers it.
    if (replay ? clock >= replay.duration : s.finished && s.elapsed > s.time + 1.6) {
      told = true;
      mode = "finish";
      notify({ type: "finish", frame: s, run: replay ? undefined : tape.finish(chosen, board) });
    } else if (now - lastReport > 32) {
      notify({ type: "frame", frame: s, clock });
      lastReport = now;
    }
  };
  requestAnimationFrame(draw);
  notify({ type: "ready", rider: chosen });
  return { stop, send(c) {
    switch (c.type) {
      case "input": keys = c.keys; tap ||= keys.jump; break;
      case "resize": resize(c.width, c.height); break;
      case "pause": paused = c.on; previous = 0; keys = HANDS_OFF; tap = false; break;
      case "camera": seat = c.seat; turned = true; eyes.cut(); break;
      case "menu": void change(chosen, "menu").catch(failed); break;
      case "rider": void change(c.id, "menu").catch(failed); break;
      case "race": void change(chosen, "race", c.ghost).catch(failed); break;
      case "replay": void change(c.run.rider, "replay", c.run).catch(failed); break;
      case "seek": if (replay && mode === "replay") clock = c.seconds; break;
    }
  } };
}
