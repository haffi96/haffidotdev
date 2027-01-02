/** Cameras that follow the surfer without ever dipping into the water. */
import { add, clamp, dot, length, lerp, mad, mix3, scale, smoothstep, sub, type Vec3 } from "@haffi/engine/math";
import { Spring } from "@haffi/engine/sim/spring";
import type { View } from "@haffi/engine/renderer";
import { surfacePoint, type Breaker } from "@haffi/engine/surface/breaker";
import type { Surfer } from "./surfer.ts";

export const CAMERAS = ["chase", "first", "ahead", "beach"] as const;
/** Players switch between `CAMERAS`. The portrait is for the start screen, where they choose who to be. */
export type CameraName = (typeof CAMERAS)[number] | "portrait";

export class FollowCamera {
  name: CameraName = "chase";
  readonly #wave: Breaker;
  #offset: Vec3 | undefined;
  #aim: Vec3 = [0, 0, 0];
  #air = 0;
  #boom = new Spring(0.98, 5);
  #heave = new Spring(1.8, 6);
  #swing = new Spring(0.95, 7.5);
  #lead = new Spring(0.78, 7);
  #hood = new Spring(0.85, 9);
  #speed = 0;
  readonly #motion: number;
  #bank = 0;
  #spray = 0;
  #wasFlying = false;
  #fall = 0;
  #time = 0;
  #chest: Vec3 = [0, 0, 0];
  #clearance: Vec3 = [0, 0, 0];
  #low = surfacePoint();
  #high = surfacePoint();

  constructor(wave: Breaker, reducedMotion = false) {
    this.#motion = reducedMotion ? 0 : 1;
    this.#wave = wave;
  }

  cut(name: CameraName = this.name) {
    this.name = name;
    this.#offset = undefined;
    this.#boom.reset();
    this.#heave.reset();
    this.#swing.reset();
    this.#lead.reset();
    this.#hood.reset();
    this.#air = this.#fall = this.#speed = this.#bank = this.#spray = 0;
    this.#wasFlying = false;
  }

  get lens() {
    return this.name === "chase" ? this.#spray * this.#motion : 0;
  }

  view(surfer: Surfer, aspect: number, dt: number): View {
    const { board } = surfer;
    // Follow sustained speed and rail pressure. Filter out chatter from the individual patches.
    const bank = board.afloat && board.manned ? -dot(board.left, board.contact.normal) : 0;
    this.#bank += (clamp(bank, -0.25, 0.25) - this.#bank) * (1 - Math.exp(-dt * 6));
    this.#speed += (smoothstep(10, 19, board.speed) - this.#speed) * (1 - Math.exp(-dt * 3));
    this.#spray *= Math.exp(-dt * 1.8);
    if (this.#wasFlying && board.afloat) {
      const impact = smoothstep(3, 10, board.impact);
      this.#spray = Math.max(this.#spray, impact * 0.48);
      this.#heave.velocity -= impact * 5.5;
    }
    if (!this.#wasFlying && surfer.sent) this.#heave.velocity -= 3.2;
    this.#wasFlying = board.airborne;
    const { position, velocity } = surfer.focus;
    // In the air the camera hangs back and rises late, so that the height of a jump shows.
    const flying = board.airborne || !board.manned ? 1 : 0;
    this.#air += (flying - this.#air) * (1 - Math.exp(-dt * (flying ? 3 : 1.6)));
    this.#chest = this.#offset
      ? add(position, scale(sub(this.#chest, position), Math.exp(-dt * lerp(60, 5, this.#air))))
      : position;
    const chest: Vec3 = [lerp(position[0], this.#chest[0], 0.5), this.#chest[1], lerp(position[2], this.#chest[2], 0.7)];
    // Filter the curl crossing itself. The edge can whip across the
    // rider in a frame, much faster than a camera operator would reframe.
    if (!this.#offset) this.#hood.reset(surfer.enclosure);
    const inside = clamp(this.#hood.step(surfer.enclosure, dt), 0, 1);
    // Tip towards the launch on the way up, then reveal the landing.
    // No added horizon oscillation when the board skips over chop.
    const lead = this.#lead.step(board.manned ? clamp(velocity[1] / 6, -1, 1) : 0, dt)
      * this.#motion * (1 - inside);
    // Swing out towards open water on the shoulder. Follow the launch late,
    // then catch the impact and settle back into the close barrel view.
    const climb = smoothstep(1.25, this.#wave.options.height * 0.63, position[1]) * (1 - inside);
    const wide = this.#boom.step(surfer.sent ? 1 : climb * 0.46 + 0.23 * surfer.pump, dt);
    const bounce = this.#heave.step(0.33 * surfer.pump, dt) * this.#motion;
    // Follow the arc of a cutback. Ease around a small portion of an aerial
    // rotation so the horizon stays stable even through multiple spins.
    const turning = board.airborne ? board.spin[1] * 0.09 : surfer.lean * 0.7 + board.turning * 0.22;
    const swing = this.#swing.step(board.manned ? clamp(turning, -1, 1) : 0, dt)
      * (1 - 0.62 * inside) * this.#motion;
    const arc = swing * (1 + 0.65 * this.#air);
    const open = smoothstep(35, 22, board.contact.u) * (1 - this.#air);
    const tall = clamp((1 - aspect) * 1.6, 0, 1);
    this.#time += dt;
    let offset: Vec3;
    let aim: Vec3;
    let fov: number;
    switch (this.name) {
      case "ahead":
        offset = [lerp(4.3, 3.7, inside) + arc * 0.15, 0.35 + bounce * 0.35, lerp(2.4, 1.5, inside) - arc * 0.46];
        aim = [-0.9, 0.12, -0.15];
        fov = lerp(0.8, 1.0, tall);
        break;
      case "portrait": {
        // Drifts round the rider, from full figure to face and back.
        const near = 0.5 - 0.5 * Math.cos(this.#time * 0.32) * this.#motion;
        const turn = 0.5 + 0.22 * Math.sin(this.#time * 0.21) * this.#motion;
        const far = lerp(2.7, 1.55, near);
        offset = [Math.cos(turn) * far, lerp(0.02, 0.2, near), Math.sin(turn) * far];
        // The rider stands to the right of the menu, or above it on a phone.
        const aside = lerp(0.62, 0, tall) * (far / 2.7);
        aim = [-Math.sin(turn) * -aside, lerp(-0.02, 0.24, near) - tall * lerp(0.42, 0.24, near), -Math.cos(turn) * aside * -1];
        fov = lerp(0.72, lerp(1.1, 0.92, near), tall);
        break;
      }
      case "beach":
        offset = [3.5 - 0.85 * arc, 1.1 + climb * 0.4, 13 + 0.3 * arc];
        aim = [0.5, 0.9, 0];
        fov = lerp(0.62, 0.95, tall);
        break;
      default:
        offset = [lerp(-3.04, -2.92, inside) - 0.66 * tall, lerp(0.5, 0.27, inside) - 0.14 * this.#speed, lerp(1.5, 0.95, inside) - 0.52 * tall];
        // Leave room for the trailing rail in a narrow viewport.
        aim = [lerp(2.2, 1.38, tall), lerp(0.045, 0.19, tall), lerp(-0.1, -0.56, tall)];
        offset = add(offset, [
          -0.61 * wide + 0.22 * arc - 0.34 * open,
          wide * 0.32 + 0.10 * swing + 0.42 * open,
          wide * 2.05 + 0.58 * arc + 0.64 * open,
        ]);
        // Cross the curtain of spray with the rider on a return from the flats.
        const returning = open * smoothstep(-0.5, -3.5, velocity[2]);
        offset[2] -= returning * 2.4;
        aim = mix3(aim, [0.65, 0.05, -0.1], clamp(wide, 0, 1));
        aim[2] -= 0.24 * swing * (1 - 0.6 * tall);
        fov = lerp(0.93, 1.21, tall) + inside * 0.1 + this.#speed * 0.13 * this.#motion + wide * 0.064;
    }
    // A fall is watched from further off, on the shore side, where both rider and board can be seen.
    this.#fall = board.manned ? 0 : this.#fall + (1 - this.#fall) * (1 - Math.exp(-dt * 2.2));
    offset = mix3(scale(offset, 1 + this.#air * 0.055), [this.name === "ahead" ? 3 : -2.5, 2.1, 6.5], this.#fall);
    aim = scale(aim, 1 - this.#air * 0.7);
    if (this.name === "chase" || this.name === "ahead") {
      aim[1] += lead * lerp(0.16, 0.42, this.#air);
    }
    const cut = !this.#offset;
    const ease = this.#offset ? 1 - Math.exp(-dt * 5) : 1;
    // Lags behind height changes, so that drops and climbs read as motion.
    this.#offset = mix3(this.#offset ?? offset, add(offset, [0, -velocity[1] * 0.07 * (1 - this.#air), -velocity[2] * 0.05]), ease);
    this.#aim = mix3(this.#aim, aim, ease);
    let eye = add(chest, this.#offset);
    if (this.name === "chase") eye[1] += bounce;
    const desired = eye;
    for (const [near, u] of [[this.#high, 58], [this.#low, Math.min(40, board.contact.u)]] as const) {
      near.u = u;
      this.#wave.nearest(eye, near);
      const gap = dot(sub(eye, near.position), near.normal);
      const room = this.name === "beach" ? 1 : 0.55;
      const far = Math.hypot(...sub(eye, near.position));
      // The tube can wet the lens without a landing. Accumulate a light
      // mist only near active foam, clearing as the camera leaves the lip.
      if (far < 1.8 && near.foam > 0.1) {
        const mist = 0.37 * near.foam * smoothstep(1.8, 0.2, far);
        this.#spray += Math.max(0, mist - this.#spray) * (1 - Math.exp(-dt * 9));
      }
      // The lip folds back on itself. Never shove the camera through it
      // when the nearest point switches to the far side of the curl.
      const contact = near === this.#high ? smoothstep(-0.9, 0, gap) : 1;
      if (gap < room) eye = mad(eye, near.normal, (room - gap) * contact * smoothstep(2, 1, far));
    }
    // Surface queries can change branches at the breaking lip. Limit
    // the correction itself so the camera can still track a fast rider.
    const correction = sub(eye, desired);
    const distance = length(sub(correction, this.#clearance));
    this.#clearance = cut || distance <= 5 * dt ? correction : mix3(this.#clearance, correction, 5 * dt / distance);
    eye = add(desired, this.#clearance);
    const roll = this.name === "chase"
      ? clamp(this.#bank * 0.36 * this.#motion + swing * 0.045 + bounce * 0.06, -0.11, 0.11) : 0;
    // Every ride runs along the wave, whichever way the camera looks.
    return { eye, target: add(chest, this.#aim), heading: Math.PI / 2, up: [0, 1, roll], fov };
  }
}
