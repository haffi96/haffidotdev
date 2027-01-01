import { openGpu } from "@haffi/engine/gpu/device";
import { clamp, lerp, qRotate } from "@haffi/engine/math";
import { QUALITY, Renderer, type View } from "@haffi/engine/renderer";
import type { RiderId } from "@haffi/engine/rider/cast";
import { createBoat } from "./boat.ts";
import { bedHeight, center, halfWidth, height, rocks } from "./course.ts";
import { Kayak, type KayakFrame } from "./physics.ts";
import { createRiver, riverLook } from "./river.ts";
import { RaceTape, readRun, type Run } from "./replay.ts";
import type { Mode, Notify, Session, Setup } from "./session.ts";

const idle = { left: false, right: false, roll: false, back: false };
type Craft = Awaited<ReturnType<typeof createBoat>>;

function follow(frame: KayakFrame, aspect: number, reduced: boolean, menu: boolean, time: number): View {
  const [x, y, z] = frame.position;
  const narrow = clamp((1.4 - aspect) / 0.9, 0, 1);
  if (menu) {
    const swing = reduced ? 0 : Math.sin(time * 0.26) * 0.26;
    const distance = 3.3 + narrow * 0.95;
    // Leave the left side of a landscape screen clear for the course menu.
    const pan = clamp((aspect - 1) * 1.65, 0, 1.65);
    const dx = Math.sin(0.73 + swing), dz = Math.cos(0.73 + swing);
    return {
      eye: [x + dx * distance - dz * pan, y + 1.43, z + dz * distance + dx * pan],
      target: [x - 0.11 - dz * pan, y + 0.13 - narrow * 0.36, z + dx * pan],
      fov: 0.8 + narrow * 0.42,
    };
  }
  const aim = qRotate(frame.rotation, [0, 0, 1]);
  const bend = (center(z + 9) - center(z)) / 9;
  const dir = lerp(bend, aim[0], reduced ? 0.05 : 0.27);
  const back = 3.51 + .59 * narrow;
  const ez = z - back;
  const margin = halfWidth(ez) - 0.75;
  const ex = center(ez) + clamp(x - back * dir - center(ez), -margin, margin);
  const above = Math.max(lerp(bedHeight(x, z), y, reduced ? 0.12 : 0.29) + 1.42, bedHeight(ex, ez) + 1.26);
  return {
    eye: [ex, above, ez],
    up: [reduced ? 0 : .13 * Math.sin(frame.bank) + .047 * (aim[0]-bend), 1, 0],
    target: [x + 2 * dir, lerp(y, bedHeight(x, z + 2), 0.42) + 0.59, z + 2],
    fov: 0.81 + 0.44 * narrow + (reduced ? 0 : clamp((frame.speed - 6) * 0.013, 0, 0.08)),
  };
}

/** Damp the boom, not the subject, so the bow stays readable when the
 * horizon disappears. Snap on rewind, scene changes and long seeks. */
export class Chase {
  #previous?: View;
  #time = -1;
  #air = false;
  #impact = 0;
  lens = 0;
  track(s: KayakFrame, aspect: number, reduced = false, menu = false) {
    const view = follow(s, aspect, reduced, menu, s.elapsed);
    const dt = s.elapsed - this.#time;
    const cut = dt < 0 || dt > .16 || reduced || menu;
    if (cut) this.#impact = 0;
    else if (this.#air && !s.airborne) this.#impact = clamp((s.speed-4)/5,0,1);
    this.#impact *= Math.exp(-Math.max(0,dt)*4.1);
    this.#air = s.airborne;
    this.#time = s.elapsed;
    this.lens = reduced ? 0 : Math.min(.56,Math.acos(Math.cos(s.bank))*.18+this.#impact*.41);
    if (!cut && this.#previous) {
      const old = this.#previous;
      view.eye[0] = lerp(old.eye[0],view.eye[0],1-Math.exp(-dt*11));
      view.eye[1] = Math.max(bedHeight(view.eye[0],view.eye[2])+.84,
        lerp(old.eye[1],view.eye[1]-.37*this.#impact,1-Math.exp(-dt*12)));
      view.target[1] = lerp(old.target[1],view.target[1],1-Math.exp(-dt*18));
      view.fov = lerp(old.fov,view.fov,1-Math.exp(-dt*6));
    }
    // The stern can turn around a boulder while the boom is still above
    // its upstream side. Raise the eye before the view crosses the crown.
    if (!menu) {
      const [x, y, z] = s.position;
      const dx = view.eye[0] - x, dz = view.eye[2] - z;
      for (const r of rocks) {
        if (Math.abs(r.z-z) > 8) continue;
        const t = clamp(((r.x-x)*dx + (r.z-z)*dz)/(dx*dx+dz*dz),.25,1);
        const gap = Math.hypot(x+t*dx-r.x,z+t*dz-r.z);
        const weight = clamp((r.radius*1.48+1.2-gap)/1.2,0,1);
        const roof = bedHeight(r.x,r.z) + r.radius*1.1 + .36;
        const clearance = y+.54+(roof-y-.54)/t;
        view.eye[1] = lerp(view.eye[1],Math.max(view.eye[1],clearance),weight*weight*(3-2*weight));
      }
    }
    this.#previous = menu ? undefined : view;
    return view;
  }
}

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
  const renderer = await Renderer.create(gpu, { look: riverLook, output, quality: setup.mobile ? QUALITY.medium : QUALITY.high });
  renderer.motion = !setup.reduced;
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
  let tape: RaceTape | undefined;
  let keys = idle;
  let tap = idle;
  let mode: Mode = "menu";
  let paused = false;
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
  const camera = new Chase();
  const gaps: number[] = [];
  const draw = (now: number) => {
    if (stopped) return;
    requestAnimationFrame(draw);
    const gap = previous ? now - previous : 0;
    previous = now;
    if (paused || mode === "finish") return;
    const dt = Math.min(gap / 1000, 0.1);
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
    tape?.sample(s);
    boat.update(s);
    renderer.waterLevel = bedHeight(s.position[0], s.position[2]);
    river.update(s);
    renderer.actors.length = 2;
    renderer.actors[0] = river;
    renderer.actors[1] = boat;
    if (rival && ghost && s.elapsed < ghost.take.duration) {
      const other = readRun(ghost, s.elapsed);
      if (Math.hypot(other.position[0] - s.position[0], other.position[2] - s.position[2]) > 0.45) {
        rival.update(other);
        renderer.actors.push(rival);
      }
    }
    const view = camera.track(s, canvas.width / canvas.height, setup.reduced, mode === "menu");
    renderer.lens = camera.lens;
    renderer.render(ctx.getCurrentTexture().createView(), view, { position: s.position, radius: 2.4, speed: s.speed }, s.elapsed);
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
      case "menu": void change(chosen, "menu").catch(failed); break;
      case "rider": void change(c.id, "menu").catch(failed); break;
      case "race": void change(chosen, "race", c.ghost).catch(failed); break;
      case "replay": void change(c.run.rider, "replay", c.run).catch(failed); break;
      case "seek": if (replay) clock = c.seconds; break;
    }
  } };
}
