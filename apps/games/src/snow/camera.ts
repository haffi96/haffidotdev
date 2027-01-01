import { clamp, lerp, mad, mix3, normalize, smoothstep, type Vec3 } from "@haffi/engine/math";
import type { View } from "@haffi/engine/renderer";
import { center, halfWidth, height } from "./piste.ts";
import type { SnowFrame } from "./physics.ts";

/** The menu: the rider at the top of the run, with the valley behind them. */
export function orbit(s: SnowFrame, aspect: number, reduced: boolean, time: number): View {
  const [x, y, z] = s.position, narrow = clamp((1.4 - aspect) / 0.9, 0, 1);
  const a = -2.62 + (reduced ? 0 : Math.sin(time * 0.2) * 0.16), far = 3.5 + narrow * 1.1;
  // Leave the left side of a landscape screen clear for the menu.
  const pan = clamp((aspect - 1) * 1.3, 0, 1.15), dx = Math.sin(a), dz = Math.cos(a);
  const ex = x + dx * far - dz * pan, ez = z + dz * far + dx * pan;
  return { eye: [ex, Math.max(y + 1.25, height(ex, ez) + 0.5), ez], target: [x - dz * pan, y + 0.92 - narrow * 0.32, z + dx * pan], fov: 0.74 + narrow * 0.42 };
}

/** Follows low behind the rider on a 24 mm lens, as a friend with a camera would: late into every turn, hanging back
 * under a jump, and looking where the run goes. */
export class Chase {
  #at: Vec3 = [0, 0, 0]; #way = 0; #gaze: Vec3 = [0, 0, 0];
  #speed = 0; #roll = 0; #high = 0; #jolt = 0; #kick = 0; #round = 0;
  #last = -1; #air = false;

  view(s: SnowFrame, aspect: number, reduced: boolean): View {
    const narrow = clamp((1.3 - aspect) / 0.8, 0, 1), dt = s.elapsed - this.#last, [x, y, z] = s.position;
    const going = s.speed > 1 ? Math.atan2(s.velocity[0], s.velocity[2]) : this.#way;
    const run = Math.atan2(center(z + 16) - center(z), 16), way = lerp(run, clamp(going, run - 1.3, run + 1.3), reduced ? 0.25 : 0.55);
    const low = y - Math.max(0, s.above) * 0.35;
    const ahead = mad([x, y + 0.95 + (s.airborne ? 0.05 : 0), z], normalize([Math.sin(way), -0.28, Math.cos(way)]), 1.5 + this.#speed * 0.06);
    if (this.#last < 0 || dt < 0 || dt > 0.3) {
      this.#at = [x, low, z]; this.#way = way; this.#gaze = ahead; this.#speed = s.speed; this.#roll = this.#high = this.#jolt = this.#kick = this.#round = 0;
    } else if (dt > 0) {
      const ease = (rate: number) => 1 - Math.exp(-rate * dt);
      this.#way += (way - this.#way) * ease(s.airborne ? 1.6 : 2.7);
      this.#at = [x, this.#at[1] + (low - this.#at[1]) * ease(s.airborne ? 5 : 11), z];
      // Moving with the rider first, then easing what is left, keeps them from sliding about the picture at speed.
      for (const i of [0, 1, 2] as const) { this.#gaze[i] += s.velocity[i] * dt; this.#gaze[i] += (ahead[i] - this.#gaze[i]) * ease(i === 1 ? 7 : 5); }
      this.#speed += (s.speed - this.#speed) * ease(1.8);
      this.#roll += (clamp(s.edge * 0.13, -0.11, 0.11) - this.#roll) * ease(2.6);
      this.#high += ((s.airborne ? clamp(s.above * 0.22, 0, 0.9) : 0) - this.#high) * ease(2.2);
      if (this.#air && !s.airborne) this.#kick -= 2.6 * s.impact;
      this.#kick += (-this.#jolt * 130 - this.#kick * 12) * dt;
      this.#jolt += this.#kick * dt;
      // Past the line, swing round to see who it was.
      if (s.finished) this.#round += ((reduced ? 0 : 2.35) - this.#round) * ease(0.3 + 1.1 * smoothstep(0.2, 2.5, s.elapsed - s.time));
    }
    this.#last = s.elapsed; this.#air = s.airborne;
    const rush = smoothstep(7, 21, this.#speed), round = this.#way + this.#round, back = 3.35 + 1.15 * narrow + 0.55 * rush + this.#high * 0.9;
    const ez = this.#at[2] - Math.cos(round) * back, mid = center(ez), off = this.#at[0] - Math.sin(round) * back - mid;
    // Stay short of the trees, and film whoever rides into them from the edge of the run.
    const room = halfWidth(ez) + 2.5, past = Math.max(0, Math.abs(off) - room), ex = mid + Math.sign(off) * (Math.min(Math.abs(off), room) + 2 * (1 - Math.exp(-past / 2)));
    let floor = -1e9;
    for (const t of [0, 0.35, 0.7]) floor = Math.max(floor, height(lerp(ex, x, t), lerp(ez, z, t)) + 0.75 * (1 - t));
    const jolt = reduced ? 0 : this.#jolt;
    const ey = Math.max(this.#at[1] + 2.15 + 0.5 * narrow - this.#high * 0.5, floor) + jolt;
    const face = smoothstep(0, 1.6, this.#round);
    return {
      eye: [ex, ey - 0.75 * face, ez], target: mix3([this.#gaze[0], this.#gaze[1] - 0.1 * narrow + jolt * 0.5, this.#gaze[2]], [x, y + 0.95, z], face), heading: run,
      up: [reduced ? 0 : this.#roll * Math.cos(this.#way), 1, reduced ? 0 : -this.#roll * Math.sin(this.#way)], fov: 0.9 + 0.34 * narrow + (reduced ? 0 : 0.17 * rush),
    };
  }
}
