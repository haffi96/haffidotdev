import { clamp, qAxis, qMul, type Quat, type Vec3 } from "@haffi/engine/math";
import { center, current, gates, halfWidth, height, LENGTH, rocks } from "./course.ts";

export type KayakInput = { left: boolean; right: boolean; back: boolean; roll: boolean };
export type KayakFrame = {
  position: Vec3;
  rotation: Quat;
  bank: number;
  speed: number;
  /** A stroke runs from 0 to 1, with -1 for the blade in the air. */
  left: number;
  right: number;
  back: boolean;
  elapsed: number;
  penalty: number;
  nextGate: number;
  passed: number;
  hits: number;
  capsizes: number;
  capsized: boolean;
  rolling: boolean;
  airborne: boolean;
  finished: boolean;
};

const DT = 1 / 120;
const STROKE = 0.625;
const RECOVERY = 0.62;
const RADIUS = 0.34;
const HALF = 0.98;
const TAU = Math.PI * 2;

/** A single double-ended paddle. Input chooses a blade at the catch, the
 * pull applies thrust off centre, then both blades clear the water. */
class Paddle {
  side = 0;
  phase = 0;
  back = false;
  sweep = false;
  #last = -1;
  #held = 0;
  #queued = 0;

  step(input: KayakInput, bracing: boolean) {
    const held = (input.left ? 1 : 0) | (input.right ? 2 : 0);
    const pressed = held & ~this.#held;
    this.#held = held;
    if (bracing) {
      // Stop thrust immediately. Keep the grip in place until the
      // brace takes over so the paddle cannot jump through the rider.
      this.#queued = 0;
      return 0;
    }
    if (pressed && this.side && this.phase > 0.48) this.#queued = pressed;
    if (!this.side) {
      const blades = held || this.#queued || (input.back ? 3 : 0);
      this.#queued = 0;
      if (!blades) return 0;
      this.side = blades === 3 ? -this.#last : blades === 1 ? 1 : -1;
      this.#last = this.side;
      this.back = input.back;
      this.sweep = blades !== 3;
      this.phase = 0;
    }
    this.phase += DT / STROKE;
    if (this.phase >= 1 - 1e-9) this.side = 0;
    return (this.back ? -1 : 1) * Math.sin(Math.PI * Math.min(1, this.phase / 0.6));
  }
}

export class Kayak {
  #x = center(0);
  #y = height(this.#x, 0);
  #z = 0;
  #vx = 0;
  #vy = 0;
  #vz = 0;
  #yaw = 0;
  #turn = 0;
  #pitch = 0;
  #bank = 0;
  #airborne = false;
  #paddle = new Paddle();
  #rollHeld = false;
  #flip = 0;
  #righting = false;
  #impact = 0;
  /** How long the hull has been pinned against rock, seconds. */
  #pinned = 0;
  #remaining = 0;
  #elapsed = 0;
  #nextGate = 0;
  #passed = 0;
  #hits = 0;
  #capsizes = 0;

  step(dt: number, input: KayakInput) {
    this.#remaining += dt;
    while (this.#remaining + 1e-10 >= DT && this.#z < LENGTH) {
      this.#remaining -= DT;
      this.#tick(input);
    }
  }

  #tick(input: KayakInput) {
    this.#elapsed += DT;
    this.#impact = Math.max(0, this.#impact - DT);
    if (input.roll && !this.#rollHeld) {
      this.#righting = true;
      if (!this.#flip) this.#flip = this.#bank < 0 ? -1 : 1;
    }
    this.#rollHeld = input.roll;
    const stroke = this.#paddle.step(input, !!this.#flip);
    const pull = this.#airborne ? 0 : stroke;
    const side = this.#paddle.side;
    const flow = current(this.#x, this.#z);
    const tangent = Math.atan((center(this.#z + 2) - center(this.#z - 2)) / 4);

    // The stern tracks the current. A left catch pulls the bow to the
    // right (-X), with a stronger moment when only one blade is used.
    const moment = side * pull * (this.#paddle.sweep ? 7.4 : 2.5);
    this.#turn += DT * (4.1 * (tangent - this.#yaw) - 3.1 * this.#turn - moment);
    this.#yaw += DT * this.#turn;
    const sx = Math.sin(this.#yaw);
    const sz = Math.cos(this.#yaw);
    const rx = this.#vx - flow[0];
    const rz = this.#vz - flow[2];
    const ahead = rx * sx + rz * sz;
    const slip = rx * sz - rz * sx;
    const drive = this.#airborne ? 0 : pull * 8.6 - ahead * (0.62 + 0.1 * Math.abs(ahead));
    const keel = this.#airborne ? 0 : -slip * 3.8;
    this.#vx += DT * (sx * drive + sz * keel);
    this.#vz += DT * (sz * drive - sx * keel);
    const oldX = this.#x;
    const oldZ = this.#z;
    this.#x += DT * this.#vx;
    this.#z += DT * this.#vz;
    this.#contact(sx, sz);
    this.#float(sx, sz);
    const gate = gates[this.#nextGate];
    if (gate && this.#z >= gate.z) {
      const x = oldX + (this.#x - oldX) * (gate.z - oldZ) / (this.#z - oldZ);
      if (Math.abs(x - gate.x) <= gate.halfWidth && !this.#flip) this.#passed++;
      this.#nextGate++;
    }
  }

  #contact(sx: number, sz: number) {
    const shore = center(this.#z);
    const margin = halfWidth(this.#z) - RADIUS - HALF * Math.abs(sx);
    if (Math.abs(this.#x - shore) > margin) {
      const sign = Math.sign(this.#x - shore);
      this.#x = shore + sign * margin;
      this.#vx = -sign * Math.max(0.7, Math.abs(this.#vx) * 0.4);
      this.#turn -= sign * DT * 6;
    }

    // Closest point on the keel segment gives capsule contacts at the bow,
    // along the side and at the stern. A glancing blow kicks the hull round.
    let touching = false;
    for (const rock of rocks) {
      const dz = rock.z - this.#z;
      const reach = rock.radius + RADIUS;
      if (Math.abs(dz) > HALF + reach) continue;
      const dx = rock.x - this.#x;
      const arm = clamp(dx * sx + dz * sz, -HALF, HALF);
      const nx = arm * sx - dx;
      const nz = arm * sz - dz;
      const d = Math.hypot(nx, nz);
      if (d >= reach) continue;
      touching = true;
      const x = d ? nx / d : sz;
      const z = d ? nz / d : -sx;
      this.#x += x * (reach - d);
      this.#z += z * (reach - d);
      const hit = Math.max(0, -(x * this.#vx + z * this.#vz));
      this.#vx += x * hit * 1.24;
      this.#vz += z * hit * 1.24;
      if (hit < 0.8 || this.#impact > 0) continue;
      this.#hits++;
      this.#impact = 0.8;
      this.#turn += arm * (x * sz - z * sx) * hit * 0.42;
      // A head-on impact sheds speed and slides off on the nearer side.
      this.#vx += (Math.sign(x) || 1) * hit * 0.26;
      if (hit > 5.45 && !this.#flip) {
        this.#capsizes++;
        this.#flip = x < 0 ? -1 : 1;
      }
    }
    this.#free(touching);
  }

  /** Water piling up behind a pinned hull works it backwards and out towards the main flow. */
  #free(touching: boolean) {
    const slow = Math.hypot(this.#vx, this.#vz) < 2.5;
    this.#pinned = touching && slow ? this.#pinned + DT : Math.max(0, this.#pinned - DT * 0.7);
    if (this.#pinned < 0.5) return;
    const push = Math.min(2, this.#pinned) * 7 * DT;
    const side = Math.sign(center(this.#z) - this.#x) || 1;
    this.#vx += side * push;
    this.#vz -= push * 1.2;
    this.#turn += side * push * 0.25;
  }

  #float(sx: number, sz: number) {
    const at = (forward: number, left: number) =>
      height(this.#x + sx * forward + sz * left, this.#z + sz * forward - sx * left, this.#elapsed);
    const bow = at(1, 0);
    const stern = at(-1, 0);
    const port = at(0, RADIUS);
    const starboard = at(0, -RADIUS);
    const surface = (bow + stern + 2 * (port + starboard)) / 6;
    // Buoyancy can push upwards, but the water can't pull the hull down a ledge.
    this.#vy += DT * Math.max(-9.81, (surface - this.#y) * 140 - this.#vy * 13);
    this.#y += DT * this.#vy;
    this.#airborne = this.#y - surface > 0.46;
    const pitch = this.#airborne ? Math.atan2(-this.#vy, Math.max(1, this.#vz)) : Math.atan((stern - bow) / 2);
    this.#pitch += DT * 12 * (pitch - this.#pitch);
    if (!this.#flip) {
      // Edge into the turn, and let waves rock the hull.
      const heel = (port - starboard) * 0.9 - this.#turn * 0.27;
      this.#bank += DT * 8 * (heel - this.#bank);
      return;
    }
    const angle = Math.min(this.#righting ? TAU : Math.PI, this.#flip * this.#bank + Math.PI * DT / RECOVERY);
    this.#bank = this.#flip * angle;
    if (angle >= Math.PI) this.#paddle.side = 0;
    if (angle >= TAU) {
      this.#bank = this.#flip = 0;
      this.#righting = false;
    }
  }

  frame(): KayakFrame {
    const yaw = qAxis([0, 1, 0], this.#yaw);
    const pitch = qAxis([1, 0, 0], this.#pitch);
    const roll = qAxis([0, 0, 1], this.#bank);
    return {
      position: [this.#x, this.#y, this.#z], rotation: qMul(qMul(yaw, pitch), roll),
      bank: this.#bank, speed: Math.hypot(this.#vx, this.#vz),
      left: this.#paddle.side === 1 ? this.#paddle.phase : -1,
      right: this.#paddle.side === -1 ? this.#paddle.phase : -1, back: this.#paddle.back,
      elapsed: this.#elapsed, nextGate: this.#nextGate, passed: this.#passed,
      penalty: 2 * (this.#nextGate - this.#passed) + 3 * this.#capsizes,
      hits: this.#hits, capsizes: this.#capsizes, finished: this.#z >= LENGTH,
      capsized: !!this.#flip && !this.#righting, rolling: this.#righting, airborne: this.#airborne,
    };
  }
}
