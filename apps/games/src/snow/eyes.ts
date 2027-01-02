import { add, clamp, lerp, mad, mix3, normalize, qRotate, smoothstep, sub, type Vec3 } from "@haffi/engine/math";
import type { View } from "@haffi/engine/renderer";
import { FirstPerson } from "@haffi/engine/rider/eyes";
import type { Pose } from "@haffi/engine/rider/skeleton";
import { center, gates, height, kickers } from "./piste.ts";
import { turnTo, type SnowFrame } from "./physics.ts";

/** Seconds since the view began to leave the rider's eyes, or less than 0. Nobody wants to tumble down a hill with the
 * camera on their head, and past the line it is time to see who it was. */
const leaving = (s: SnowFrame) => (s.fallen >= 0 ? s.fallen : s.finished ? s.elapsed - s.time - 0.9 : -1);

/** Through the rider's goggles: looking down the run and not where the chest points, with the nose of the board and both
 * gloves at the bottom of the picture. */
export class Eyes {
  readonly #person: FirstPerson; readonly #reduced: boolean;
  /** The last view from the eyes, its eye measured from the board. */
  #held: View | undefined;
  #last = -1; #rush = 0;
  constructor(reduced = false) {
    this.#person = new FirstPerson(reduced, { steady: 45, slack: 0.04, turn: 5, fastest: 1.9, lean: 0.35, tip: 0.19 });
    this.#reduced = reduced;
  }
  cut() { this.#person.cut(); this.#last = -1; this.#held = undefined; }

  /** Whether the camera is where the rider's head is, so that the head has to be left out. */
  inside(s: SnowFrame) { return leaving(s) < (this.#reduced ? 0 : 0.17); }

  /** What the rider looks at: across to the next gate or jump, into a turn, and in the air at the landing. */
  #gaze(s: SnowFrame, narrow: number): Vec3 {
    const [x, y, z] = s.position, calm = this.#reduced ? 0.5 : 1;
    const run = Math.atan2(center(z + 16) - center(z), 16);
    let way = s.speed > 1 ? run + clamp(turnTo(run, Math.atan2(s.velocity[0], s.velocity[2])), -1.2, 1.2) : run, down: number;
    if (s.airborne) {
      // A spin turns the board and the arms round under a steady gaze. Only its first part takes the eyes along.
      way += 0.055 * s.whirl * calm;
      const t = clamp(s.left, 0.6, 1.5), at = mad(s.position, s.velocity, t);
      down = clamp(Math.atan2(y + 1.3 - height(at[0], at[2]), Math.hypot(at[0] - x, at[2] - z)), 0.42, 0.6);
    } else {
      const near = [...gates, ...kickers].filter((g) => g.z > z + 4 && g.z < z + 45).sort((a, b) => a.z - b.z)[0];
      if (near) way += 0.35 * clamp(turnTo(way, Math.atan2(near.x - x, near.z - z)), -0.6, 0.6) * smoothstep(z + 4, z + 14, near.z) * smoothstep(z + 45, z + 30, near.z);
      way += 0.2 * s.edge * calm * (1 - 0.8 * narrow);
      down = clamp(0.37 + (0.55 * (y - height(x + 9 * Math.sin(way), z + 9 * Math.cos(way)))) / 9, 0.24, 0.62) + 0.2 * s.brake;
    }
    return [Math.sin(way) * Math.cos(down), -Math.sin(down), Math.cos(way) * Math.cos(down)];
  }

  /** `follow` is the view from outside, for the moments when the camera leaves the rider. Without it, it never does. */
  view(s: SnowFrame, pose: Pose, aspect: number, follow?: View): View {
    const out = follow ? leaving(s) : -1, dt = s.elapsed - this.#last;
    if (out < 0) {
      if (!(dt >= 0 && dt <= 0.3)) this.cut();
      const rush = smoothstep(6, 21, s.speed), narrow = clamp((1.78 - aspect) / 1.3, 0, 1);
      this.#rush = this.#last < 0 ? rush : this.#rush + (rush - this.#rush) * (1 - Math.exp(-2 * dt));
      this.#last = s.elapsed;
      const gaze = this.#gaze(s, narrow), left = qRotate(s.rotation, [1, 0, 0]);
      const up = s.airborne ? mad([0, 1, 0], [gaze[2], 0, -gaze[0]], 0.035 * s.whirl) : mad(qRotate(s.rotation, [0, 1, 0]), left, Math.sin(s.edge));
      const view = this.#person.view({ pose, body: add(s.position, [0.05 * gaze[0], 0.06, 0.05 * gaze[2]]), gaze, up, time: s.elapsed, aspect });
      const low = height(view.eye[0], view.eye[2]) + 0.45 - view.eye[1];
      if (low > 0) { view.eye[1] += low; view.target[1] += low; }
      view.fov = lerp(1.28, 1.48, narrow) + (this.#reduced ? 0.04 : lerp(0.1, 0.05, narrow) * this.#rush);
      view.heading = Math.atan2(center(s.position[2] + 16) - center(s.position[2]), 16);
      this.#held = { ...view, eye: sub(view.eye, s.position), target: sub(view.target, view.eye) };
      return view;
    }
    // Coming back is a cut, as the rider is set back on the board in one go.
    this.#last = -1;
    const t = this.#held && !this.#reduced ? smoothstep(0, 0.75, out) : 1;
    if (t >= 1) return follow!;
    const { eye, target, up, fov } = this.#held!, from = mix3(add(s.position, eye), follow!.eye, t);
    const ahead = normalize(mix3(target, normalize(sub(follow!.target, follow!.eye)), t));
    return { eye: from, target: add(from, ahead), up: mix3(up ?? [0, 1, 0], follow!.up ?? [0, 1, 0], t), heading: follow!.heading, fov: lerp(fov, follow!.fov, t) };
  }
}
