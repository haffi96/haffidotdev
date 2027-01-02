/** Everything on the mountain that is not the rider, and what the rider does to it. */
import { add, clamp, mad, normalize, qRotate, scale, smoothstep, sub, type Vec3 } from "@haffi/engine/math";
import type { Actor, ActorContext, Look } from "@haffi/engine/renderer";
import { powder } from "@haffi/engine/snow/powder";
import { snowfield } from "@haffi/engine/snow/snowfield";
import { equipment } from "@haffi/engine/world/equipment";
import { landscape } from "@haffi/engine/world/landscape";
import { flags, forest, peaks, snow } from "./mountain.ts";
import type { SnowFrame } from "./physics.ts";
import { height, normal } from "./piste.ts";
import type { Snowboarder } from "./rider.ts";

/** A clear morning after a night of snow. The sun stands low over the valley, so every ridge throws a long blue shadow. */
export const snowLook: Look = {
  sun: normalize([0.62, 0.42, 0.5]),
  zenith: [0.022, 0.1, 0.33], horizon: [0.3, 0.47, 0.7], dusk: [0.96, 0.84, 0.7],
  glow: [1.7, 1.25, 0.8], sunColor: [8.9, 7.9, 6.7], ambient: [0.3, 0.42, 0.63],
  cloudCover: 0.3, seed: 2.4, haze: 0.00042, exposure: 0.8, contrast: 1.06, saturation: 1.08, warmth: 0,
};

export type Scene = Actor & {
  /** Moves the mountain on to a moment in the run. `calm` leaves out the flakes that stream past a rider's own eyes. */
  update(s: SnowFrame, rider: Snowboarder, calm?: boolean): void;
  look(s: SnowFrame, eye: Vec3, target: Vec3): void;
  /** Smooths the snow over for a new run. */
  clear(): void;
};

export async function createMountain(c: ActorContext): Promise<Scene> {
  const [land, field, air, poles] = await Promise.all([
    landscape(c, { root: "/scenery", grounds: [peaks()], placements: forest(), palette: {
      stone: [0.15, 0.155, 0.17], warm: [0.21, 0.185, 0.16], soil: [0.1, 0.075, 0.05], moss: [0.06, 0.07, 0.03],
      leaves: [0.62, 0.78, 0.74], bounce: [0.75, 0.82, 0.95], wind: 0.35, tide: 0.01, snow: 0.8, clear: 6,
    }, far: 30, card: 92 }),
    snowfield(c, snow()), powder(c), equipment(c, flags()),
  ]);
  poles.update([{ position: [0, 0, 0], rotation: [0, 0, 0, 1] }]);
  let last = -1, airborne = false, owed = 0;
  let tail: Vec3 | undefined, edge: Vec3 | undefined;
  const clear = () => { field.tracks.clear(); air.clear(); last = -1; tail = edge = undefined; };
  return {
    clear,
    update(s, rider, calm = false) {
      const dt = s.elapsed - last;
      if (last < 0 || dt < 0 || dt > 0.25) { clear(); last = s.elapsed; airborne = s.airborne; return; }
      last = s.elapsed;
      if (!dt) return;
      const { position: at, rotation } = rider.board, nose = qRotate(rotation, [0, 0, 1]), left = qRotate(rotation, [1, 0, 0]);
      const up = qRotate(s.rotation, [0, 1, 0]), fling = (amount: number) => (air.roll() - 0.5) * 2 * amount;
      const toss = (from: Vec3, v: Vec3, size: number, cloud: boolean) => air.throw(from, v, s.elapsed - air.roll() * dt, size, cloud);
      const burst = (from: Vec3, n: Vec3, along: Vec3, strength: number, many: number) => {
        for (let i = Math.round(many * air.share); i > 0; i--) {
          const a = air.roll() * 6.28, out: Vec3 = [Math.cos(a), 0, Math.sin(a)], cloud = air.roll() < 0.3;
          toss(add(from, scale(out, 0.35 * air.roll())), add(scale(along, cloud ? 0.1 + 0.4 * air.roll() : 0.45 + 0.4 * air.roll()), add(scale(out, strength * (0.5 + air.roll())), scale(n, strength * (0.3 + air.roll())))), cloud ? 0.07 + 0.11 * air.roll() : 0.005 + 0.014 * air.roll() ** 2, cloud);
        }
      };
      if (s.fallen >= 0) {
        for (const hit of rider.hits) {
          burst(hit.at, normal(hit.at[0], hit.at[2]), scale(s.velocity, 0.5), clamp(hit.speed * 0.3, 0.6, 2.6), 16);
          if (hit.speed > 2.5) field.tracks.press({ ax: hit.at[0], az: hit.at[2], bx: hit.at[0] + 0.05, bz: hit.at[2] + 0.1, half: 0.2, depth: 0.1, lean: 0, rim: 0.05 });
        }
        if (s.speed > 1.5) burst(s.position, up, s.velocity, 1.3, 260 * dt * smoothstep(1, 8, s.speed));
        tail = edge = undefined; airborne = false;
        return;
      }
      if (airborne && !s.airborne) burst(at, up, s.velocity, 1.2 + 2.4 * s.impact, 50 + 170 * s.impact);
      airborne = s.airborne;
      // Loose flakes hang in the air, and going past them is how eyes tell speed over blank snow.
      if (rider.first && !calm) for (let i = 70 * dt * air.share * smoothstep(7, 18, s.speed) + air.roll(); i > 1; i--) {
        const [x, , z] = s.velocity, to = scale([x / s.speed, 0, z / s.speed], 7 + 8 * air.roll()), p = add(s.position, [to[0] + fling(4.5), 0, to[2] + fling(4.5)]);
        toss([p[0], height(p[0], p[2]) + 0.4 + 3 * air.roll(), p[2]], [fling(0.6), 1.2 + air.roll(), fling(0.6)], 0.005 + 0.007 * air.roll(), false);
      }
      if (s.airborne) {
        // What was lying on the board falls off it.
        if (s.air < 0.7) for (owed += 90 * dt * air.share; owed > 1; owed--) toss(add(at, add(scale(nose, fling(0.7)), scale(left, fling(0.13)))), add(scale(s.velocity, 0.93), [fling(0.4), 0.1, fling(0.4)]), 0.004 + 0.009 * air.roll(), false);
        tail = edge = undefined;
        return;
      }
      const lean = Math.abs(s.edge), side = Math.sign(s.edge) || 1, skid = s.brake;
      // The edge in the snow, half way along the board, and the flat of its tail.
      const low = mad(at, left, side * 0.125), from = edge, trailing = mad(at, nose, -0.5), flat = tail;
      const carve = smoothstep(0.1, 0.5, lean), depth = 0.018 + 0.085 * s.deep;
      if (from && Math.hypot(low[0] - from[0], low[2] - from[2]) < 2.5) {
        if (carve > 0.02 && skid < 0.5) field.tracks.press({ ax: from[0], az: from[2], bx: low[0], bz: low[2], half: 0.055 + 0.05 * (1 - carve) + 0.05 * s.deep, depth: (0.045 + 0.09 * carve) * (1 + 0.5 * s.deep), lean: -side, rim: 0.03 + 0.04 * carve });
      }
      if (flat && Math.hypot(trailing[0] - flat[0], trailing[2] - flat[2]) < 2.5) {
        if (skid > 0.3) field.tracks.press({ ax: flat[0], az: flat[2], bx: trailing[0], bz: trailing[2], half: 0.7, depth: 0.05 + 0.05 * s.deep, lean: 0, rim: 0.03 });
        else if (carve < 0.85) field.tracks.press({ ax: flat[0], az: flat[2], bx: trailing[0], bz: trailing[2], half: 0.135, depth: depth * (1 - carve), lean: 0, rim: 0.012 + 0.05 * s.deep });
      }
      edge = low; tail = trailing;
      // Spray comes off the edge that is held, away from the middle of the turn and up.
      const rush = smoothstep(4, 15, s.speed), out = scale(normalize(mad(left, up, -0.2)), -side);
      const much = (620 * carve * rush + 1500 * skid * smoothstep(1, 9, s.speed) + 260 * s.deep * rush + 26 * rush) * air.share;
      const travel = normalize(s.velocity);
      for (owed += much * dt; owed > 1; owed--) {
        const cloud = air.roll() < 0.24 + 0.16 * s.deep, t = air.roll();
        const along = skid > 0.5 ? fling(0.68) : rider.first ? 0.72 - 1.1 * t ** 1.5 : -0.62 + 0.9 * t ** 1.5;
        const start = add(add(at, scale(nose, along)), add(scale(left, side * 0.12 * (skid > 0.5 ? 0 : 1)), scale(up, 0.02)));
        const push = skid > 0.5 ? scale(travel, 1.4 + 2.5 * air.roll()) : scale(out, (0.8 + 3.1 * carve) * (0.35 + air.roll()));
        const rise = (0.5 + 2.9 * air.roll() ** 1.6 * Math.max(carve, skid, 0.5 * s.deep)) * (0.45 + 0.55 * rush);
        toss(start, add(add(scale(s.velocity, skid > 0.5 ? 0.62 : (rider.first ? 0.62 : 0.3) + 0.3 * air.roll()), push), add(scale(up, rise), [fling(0.5), 0, fling(0.5)])), cloud ? 0.045 + 0.1 * air.roll() * (0.5 + rush) : 0.0035 + 0.015 * air.roll() ** 3, cloud);
      }
    },
    look(s, eye, target) {
      const forward = normalize(sub(target, eye));
      land.look(eye, forward); field.look(s.position, eye, forward);
    },
    prepare(queue) { land.prepare(queue); field.prepare(queue); air.prepare(queue); poles.prepare(queue); },
    shadow(pass) { poles.shadow(pass); },
    world(pass) { land.world!(pass); field.world!(pass); },
    draw(pass) { field.draw(pass); land.draw(pass); poles.draw(pass); },
    over(pass) { air.over!(pass); },
  };
}
