import { openGpu } from "@haffi/engine/gpu/device";
import { QUALITY, Renderer } from "@haffi/engine/renderer";
import type { RiderId } from "@haffi/engine/rider/cast";
import { createBoat } from "./boat.ts";
import { Chase, orbit } from "./camera.ts";
import { height } from "./course.ts";
import { Eyes } from "./eyes.ts";
import { Kayak, type KayakFrame } from "./physics.ts";
import { createRiver, riverLook } from "./river.ts";
import { RaceTape, readRun, type Run } from "./replay.ts";
import type { Mode, Notify, Session, Setup } from "./session.ts";

const idle = { left: false, right: false, roll: false, back: false };
type Craft = Awaited<ReturnType<typeof createBoat>>;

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
  const renderer = await Renderer.create(gpu, { look: riverLook, output, reducedMotion: setup.reduced, quality: setup.mobile ? QUALITY.medium : QUALITY.high });
  const boats = new Map<string, Promise<Craft>>();
  const load = (id: RiderId, ghost = false) => {
    const key = id + (ghost ? "-ghost" : "");
    if (!boats.has(key)) boats.set(key, createBoat(renderer.context, id, ghost));
    return boats.get(key)!;
  };
  const [river, first] = await Promise.all([createRiver(renderer.context), load(setup.rider)]);
  let chosen = setup.rider;
  let boat = first;
  let rival: Craft | undefined;
  let ghost: Run | undefined;
  let replay: Run | undefined;
  let race = new Kayak();
  const chase = new Chase(), eyes = new Eyes(setup.reduced);
  let seat = setup.seat;
  let tape: RaceTape | undefined;
  let keys = idle;
  let tap = idle;
  let mode: Mode = "menu";
  let paused = false;
  /** A still picture has to be drawn again, because the canvas or the view changed under it. */
  let stale = false;
  let apart = false;
  let previous = 0, lastReport = 0, adjusted = 0, clock = 0, generation = 0;
  const resize = (width: number, height: number) => {
    canvas.width = width;
    canvas.height = height;
    renderer.resize(width, height);
    stale = true;
  };
  resize(setup.width, setup.height);
  const change = async (id: RiderId, next: Mode, record?: Run) => {
    const mine = ++generation;
    const [model, opponent] = await Promise.all([load(id), next === "race" && record ? load(record.rider, true) : undefined]);
    if (stopped || mine !== generation) return;
    boat = model;
    rival = opponent;
    ghost = opponent ? record : undefined;
    replay = next === "replay" ? record : undefined;
    mode = next;
    race = new Kayak();
    tape = next === "race" ? new RaceTape() : undefined;
    tape?.sample(race.frame());
    if (next === "menu") chosen = id;
    clock = previous = lastReport = 0;
    keys = tap = idle;
    paused = false;
    notify({ type: "ready", rider: chosen });
  };
  const gaps: number[] = [];
  const draw = (now: number) => {
    if (stopped) return;
    requestAnimationFrame(draw);
    const gap = previous ? now - previous : 0;
    previous = now;
    const still = paused || mode === "finish";
    if (still && !stale) return;
    stale = false;
    const dt = still ? 0 : Math.min(gap / 1000, 0.1);
    clock += dt;
    if (mode === "race" && dt > 0) {
      // A quick tap may begin and end between two animation frames.
      race.step(dt, tap === idle ? keys : tap);
      tap = idle;
    }
    const s = replay ? readRun(replay, clock) : race.frame();
    if (mode === "menu") {
      s.position[1] = height(0, 0, clock);
      s.elapsed = clock;
      if (!setup.reduced) {
        const phase = (clock / 2.5) % 2;
        if (phase < 1) s.left = phase;
        else s.right = phase - 1;
      }
    }
    if (!still) tape?.sample(s);
    const seated = seat === "first" && mode !== "menu";
    boat.inside(seated);
    boat.update(s);
    river.update(s);
    renderer.actors.length = 2;
    renderer.actors[0] = river;
    renderer.actors[1] = boat;
    if (rival && ghost && s.elapsed < ghost.take.duration) {
      const other = readRun(ghost, s.elapsed);
      const away = Math.hypot(other.position[0] - s.position[0], other.position[2] - s.position[2]);
      // From the seat, a ghost alongside would fill the picture. It has to get clear before it comes back.
      apart = away > (!seated ? 0.45 : apart ? 2 : 2.5);
      if (apart) {
        rival.update(other);
        renderer.actors.push(rival);
      }
    }
    const aspect = canvas.width / canvas.height;
    const view = mode === "menu" ? orbit(s, aspect, setup.reduced, clock) : seated ? eyes.view(s, boat.pose, aspect) : chase.view(s, aspect, setup.reduced);
    renderer.mirror = river.look(view.eye, view.target);
    renderer.immersion = seated ? eyes.immersion : 0;
    renderer.lens = seated ? eyes.lens : setup.reduced ? 0 : Math.min(0.56, Math.acos(Math.cos(s.bank)) * 0.18);
    renderer.render(ctx.getCurrentTexture().createView(), view, { position: s.position, radius: 2.4, speed: s.speed }, s.elapsed);
    if (still) return;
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
    if (mode === "race" && s.finished) {
      mode = "finish";
      notify({ type: "finish", frame: s, run: tape?.finish(chosen, s) });
    } else if (replay && clock >= replay.take.duration) {
      mode = "finish";
      notify({ type: "finish", frame: s });
    } else if (mode !== "menu" && now - lastReport > 32) {
      notify({ type: "frame", frame: s });
      lastReport = now;
    }
  };
  requestAnimationFrame(draw);
  notify({ type: "ready", rider: chosen });
  return { stop, send(c) {
    switch (c.type) {
      case "input":
        keys = c.keys;
        tap = {
          left: tap.left || keys.left, right: tap.right || keys.right,
          roll: tap.roll || keys.roll, back: tap.back || keys.back,
        };
        break;
      case "resize": resize(c.width, c.height); break;
      case "pause": paused = c.on; previous = 0; keys = tap = idle; break;
      case "camera":
        if (seat === c.seat) break;
        seat = c.seat;
        // Neither camera kept up while the other was in use.
        chase.cut(); eyes.cut();
        stale = true;
        break;
      case "menu": void change(chosen, "menu").catch(failed); break;
      case "rider": void change(c.id, "menu").catch(failed); break;
      case "race": void change(chosen, "race", c.ghost).catch(failed); break;
      case "replay": void change(c.run.rider, "replay", c.run).catch(failed); break;
      case "seek": if (replay) clock = c.seconds; break;
    }
  } };
}
