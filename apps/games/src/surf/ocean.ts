import { clamp, cross, lerp, mad, normalize, qBasis, smoothstep, type Vec3 } from "@haffi/engine/math";
import { SwellField } from "@haffi/engine/surface/swell";
import type { View } from "@haffi/engine/renderer";
import { paddleOnBoard } from "@haffi/engine/rider/ride";
import type { Rider } from "@haffi/engine/rider/rider";
import { jointIndex } from "@haffi/engine/rider/skeleton";
import type { Wake } from "@haffi/engine/rider/wake";
import type { Controls } from "./surfer.ts";
import type { SoundFrame } from "./sound.ts";

const HANDS = [jointIndex("handL"), jointIndex("handR")];
const REACH = 22;

export type OceanFrame = {
  paddling: boolean;
  caught: number;
  height: number;
  distance: number;
  ready: boolean;
  turning: boolean;
};

/** Positions are in the stationary ocean. The rider can travel in any direction.
 * While surfing we convert the local board position back into this same frame. */
export class Ocean {
  readonly sea: SwellField;
  x = 0;
  z = 0;
  heading = Math.PI;
  speed = 0;
  stroke = 0;
  effort = 0;
  caught = 0;
  riding?: ReturnType<SwellField["crest"]>;
  #turning = false;
  #yawRate = 0;
  #strokeTime = 0;
  #last = -Infinity;

  constructor(height: number, speed: number) {
    this.sea = new SwellField(height, speed);
  }

  get next() {
    const wave = this.sea.incoming(this.x, this.z);
    return wave.index <= this.#last ? this.sea.crest(this.#last + 1, this.x) : wave;
  }

  get frame(): OceanFrame {
    const wave = this.riding ?? this.next;
    const distance = this.riding ? 0 : this.z - wave.z;
    return {
      paddling: !this.riding, caught: this.caught, height: wave.height, distance,
      ready: distance <= REACH && !this.riding, turning: this.#turning,
    };
  }

  /** Return at the end of this ride, behind the spent crest. */
  paddle(position: Vec3, coasting = false) {
    // Quick ride can be the first wave of an open-water session.
    const index = this.riding?.index ?? this.next.index;
    this.#last = index;
    this.x = position[0];
    const crest = this.sea.crest(index, this.x);
    this.z = crest.z + (coasting ? clamp(position[2], 0, 6) - 1.5 : clamp(position[2], -8, 16) - 9);
    this.riding = undefined;
    this.speed = this.effort = this.#strokeTime = 0;
    this.heading = Math.PI;
    this.#yawRate = 0;
    this.#turning = false;
  }

  step(dt: number, { steer, pace, press }: Controls) {
    this.sea.advance += this.sea.speed * dt;
    if (this.riding) return;
    const wave = this.next;
    const distance = this.z - wave.z;
    this.#turning = press && distance <= REACH;
    const input = this.#turning ? 1 : Math.min(1, Math.hypot(steer, pace));
    // Roll into the turn, then straighten as the swell lifts the tail.
    const trim = smoothstep(15, 4, distance);
    const aim = this.#turning ? 0.38 + trim * 0.31 - steer * 0.28 : Math.atan2(-steer, -pace);
    const delta = aim - this.heading;
    const arc = Math.atan2(Math.sin(delta), Math.cos(delta));
    const rate = input > 0 ? clamp(arc * 7, -5.2, 5.2) : 0;
    this.#yawRate = lerp(this.#yawRate, rate, 1 - Math.exp(-16 * dt));
    this.heading += this.#yawRate * dt;
    this.effort = lerp(this.effort, input, 1 - Math.exp(-7 * dt));
    this.stroke += (3.9 + 2.1 * this.effort) * dt;
    const thrust = input * (this.#turning ? 4.5 + trim * 2.5 : 4.2) * (1 - 0.1 * Math.cos(2 * this.stroke));
    this.speed = lerp(this.speed, thrust, 1 - Math.exp(-3.4 * dt));
    this.x += this.speed * Math.sin(this.heading) * dt;
    this.z += this.speed * Math.cos(this.heading) * dt;
    this.#strokeTime = this.#turning ? this.#strokeTime + dt : 0;
    // Paddling over an unselected wave never starts a ride.
    if (this.#strokeTime >= 0.32 && distance <= 5.2 && Math.cos(this.heading) > 0.6 && this.speed > 3) {
      this.riding = wave;
      this.#last = wave.index;
      this.caught++;
      this.#turning = false;
      return wave;
    }
  }

  sound(elapsed = 0): SoundFrame {
    const beat = Math.sin(this.stroke + elapsed * 6);
    return { speed: this.speed * 0.09, cover: 0, rail: 0, pan: beat * 0.6, hand: this.effort * beat ** 2,
      pump: 0, kick: false, spin: 0, air: 0, launch: false, impact: 0, fall: false };
  }

  /** Continue the actual paddle trajectory as the current accelerates the board. */
  deck(elapsed = 0, heading = this.heading) {
    const { sea, speed } = this;
    const x = this.x + speed * Math.sin(this.heading) * elapsed;
    const vz = speed * Math.cos(this.heading);
    const z = this.z + elapsed * (vz + (sea.speed - vz) * elapsed * 0.65);
    const { normal, position } = sea.sample(x, z);
    const left = normalize(cross(normal, [Math.sin(heading), 0, Math.cos(heading)]));
    const nose = cross(left, normal);
    const rotation = qBasis(left, normal, nose);
    position[1] += 0.055;
    return { position, rotation, nose };
  }

  pose(rider: Rider, wake: Wake, aspect: number, dt: number, heading = this.heading): View {
    const { sea } = this;
    const { position, rotation, nose } = this.deck(0, heading);
    rider.board = { position, rotation };
    rider.light = { sky: 1, sun: 0.62, wet: 1 };
    paddleOnBoard(rider.pose, position, rotation, this.stroke, this.effort);
    wake.paddle(mad(position, nose, -0.75), this.speed, dt);
    for (const hand of HANDS) {
      const p = rider.pose.position[hand]!;
      const surface = sea.sample(p[0], p[2]).position;
      const wet = smoothstep(0.12, -0.02, p[1] - surface[1]);
      wake.splash(surface, [-nose[0], 0.8, -nose[2]], wet * this.effort * 175 * dt, 0.53, [0, 0, 0], 0.04, 0.055);
    }
    return this.view(position, aspect);
  }

  view(position: Vec3, aspect: number): View {
    const [x, lift, z] = position;
    // Keep the horizon fixed and let the rider rise into the frame with the swell.
    const tall = clamp(1 - aspect, 0, 1);
    return {
      eye: [x, 3.6 + lift * 0.84, z + 4.7 + tall],
      target: [x, 0.62 + lift * 0.79, z - 2.6],
      fov: 0.98 + tall * 0.36,
    };
  }
}
