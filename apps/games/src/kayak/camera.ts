import { clamp, lerp, qRotate, smoothstep, type Vec3 } from "@haffi/engine/math";
import type { View } from "@haffi/engine/renderer";
import { bedHeight, center, halfWidth, level } from "./course.ts";
import type { KayakFrame } from "./physics.ts";

/** The menu's slow swing round a resting boat. */
export function orbit(frame: KayakFrame, aspect: number, reduced: boolean, time: number): View {
  const [x, y, z] = frame.position;
  const narrow = clamp((1.4 - aspect) / 0.9, 0, 1);
  const swing = reduced ? 0 : Math.sin(time * 0.22) * 0.22;
  const distance = 3.5 + narrow * 0.95;
  // Leave the left side of a landscape screen clear for the course menu.
  const pan = clamp((aspect - 1) * 1.65, 0, 1.5);
  const dx = Math.sin(2.86 + swing), dz = Math.cos(2.86 + swing);
  return {
    eye: [x + dx * distance - dz * pan, y + 1.02, z + dz * distance + dx * pan],
    target: [x - dz * pan, y + 0.5 - narrow * 0.5, z + dx * pan],
    fov: 0.84 + narrow * 0.42,
  };
}

/** A 24 mm lens low behind the stern. It has weight: it trails the boat into a turn, hangs back over a ledge
 * and takes the landing a moment late. */
export class Chase {
  #heading = 0;
  #x = 0; #y = 0;
  #pitch = 0;
  #roll = 0;
  #speed = 0;
  #sink = 0; #sinkSpeed = 0;
  #yaw = 0;
  #air = false;
  #last = -1;

  cut() { this.#last = -1; }

  view(frame: KayakFrame, aspect: number, reduced: boolean): View {
    const [x, y, z] = frame.position;
    const narrow = clamp((1.3 - aspect) / 0.8, 0, 1);
    const aim = qRotate(frame.rotation, [0, 0, 1]);
    const yaw = Math.atan2(aim[0], aim[2]);
    const bend = Math.atan2(center(z + 11) - center(z), 11);
    const heading = lerp(bend, yaw, reduced ? 0.1 : 0.42);
    const dt = frame.elapsed - this.#last;
    const flat = lerp(level(z), y, 0.5);
    if (this.#last < 0 || dt < 0 || dt > 0.3) {
      this.#heading = heading; this.#x = x; this.#y = flat; this.#yaw = yaw; this.#speed = frame.speed;
      this.#roll = this.#sink = this.#sinkSpeed = this.#pitch = 0;
    } else if (dt > 0) {
      const ease = (rate: number) => 1 - Math.exp(-rate * dt);
      const turn = (yaw - this.#yaw) / dt;
      this.#heading += (heading - this.#heading) * ease(3.4);
      this.#x += (x - this.#x) * ease(9);
      this.#y += (flat - this.#y) * ease(frame.airborne ? 2.6 : 5.5);
      this.#speed += (frame.speed - this.#speed) * ease(2.2);
      this.#roll += (clamp(turn * 0.075 + Math.sin(frame.bank) * 0.12, -0.11, 0.11) - this.#roll) * ease(3);
      if (this.#air && !frame.airborne) this.#sinkSpeed -= 1.5;
      this.#sinkSpeed += (-this.#sink * 90 - this.#sinkSpeed * 9) * dt;
      this.#sink += this.#sinkSpeed * dt;
      this.#yaw = yaw;
    }
    this.#air = frame.airborne; this.#last = frame.elapsed;

    const sin = Math.sin(this.#heading), cos = Math.cos(this.#heading);
    const back = 2.97 + 1.12 * narrow + this.#speed * 0.026;
    const ez = z - back * cos;
    const margin = halfWidth(ez) - 0.9;
    const ex = center(ez) + clamp(this.#x - back * sin - center(ez), -margin, margin);
    const jolt = reduced ? 0 : this.#sink;
    // Ledges behind the boat must not swallow the lens.
    const clear = Math.max(bedHeight(ex, ez), bedHeight(ex, ez + 0.7)) + 0.95;
    const ey = Math.max(this.#y + 1.24 + 0.76 * narrow, clear) + jolt;
    // Look further down as the river falls away ahead.
    const reach = 4.6;
    const fall = clamp(level(z) - level(z + reach), 0, 2.2);
    // The boat never drops out of the bottom of the picture.
    const gaze = Math.min(this.#y + 0.79 - fall * 0.73, y + 1.0 - (ey - y - 1.5) * 0.3);
    const target: Vec3 = [x + sin * reach * 0.62, gaze - 0.12 * narrow + jolt * 0.6, z + reach * 0.62];
    const rush = smoothstep(5, 11, this.#speed);
    return { eye: [ex, ey, ez], target, heading: bend, up: [reduced ? 0 : -this.#roll, 1, 0], fov: 0.91 + 0.33 * narrow + (reduced ? 0 : 0.14 * rush) };
  }
}
