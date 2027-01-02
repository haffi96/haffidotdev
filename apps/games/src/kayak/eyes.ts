import { add, clamp, mad, qRotate, smoothstep, sub, type Vec3 } from "@haffi/engine/math";
import type { View } from "@haffi/engine/renderer";
import { FirstPerson } from "@haffi/engine/rider/eyes";
import type { Pose } from "@haffi/engine/rider/skeleton";
import { center, gates, halfWidth, height, level, rocks } from "./course.ts";
import type { KayakFrame } from "./physics.ts";

/** How far down the river a paddler reads the water. */
const REACH = 11;

/** What the paddler looks at: the water they are about to reach, or the next gate once it is near enough to steer for. */
function ahead({ position: [x, y, z], nextGate }: KayakFrame): Vec3 {
  const gate = gates[nextGate], far = gate ? gate.z - z : 0;
  const aim = smoothstep(4, 10, far) * smoothstep(34, 22, far);
  const mid = center(z + REACH) + (x - center(z)) * 0.4 - x;
  const across = mid + ((gate ? (gate.x - x) * REACH / Math.max(far, 1) : 0) - mid) * aim;
  return [across, level(z + REACH) - y - 1, REACH];
}

/** Rock and bank reach in under water, where a capsized paddler's head goes. Keeps the eyes out of both. */
function clear([x, y, z]: Vec3): Vec3 {
  const lift = y - level(z);
  for (const r of rocks) {
    const dx = x - r.x, dz = z - r.z, d = Math.hypot(dx, dz) || 1;
    const room = r.radius * (1.4 - 0.4 * smoothstep(0.3, 1, lift)) + 0.2;
    if (d < room) { x = r.x + dx * room / d; z = r.z + dz * room / d; }
  }
  const mid = center(z), wide = halfWidth(z) - 0.35 - Math.max(0, 0.3 - lift) / 0.9;
  return [mid + clamp(x - mid, -wide, wide), y, z];
}

/** From the paddler's seat: over the bow, with the blades coming through at either side.
 * In a capsize the head goes under with the boat, but the picture only tips and then levels out again, so the
 * bright surface stays overhead. */
export class Eyes {
  /** Water on the eyes, and how far under they are, for the renderer. */
  lens = 0; immersion = 0;
  readonly #person: FirstPerson; readonly #reduced: boolean;
  #wet = 0; #fizz = 0; #air = false; #under = false; #last = -Infinity;

  constructor(reduced = false) {
    this.#reduced = reduced;
    this.#person = new FirstPerson(reduced, { steady: 8, turn: 4.5, fastest: 2.2, tip: 0.42 });
  }

  cut() { this.#person.cut(); this.#last = -Infinity; }

  view(s: KayakFrame, pose: Pose, aspect: number): View {
    const nose = qRotate(s.rotation, [0, 0, 1]), yaw = Math.atan2(nose[0], nose[2]);
    const [x, y, z] = ahead(s), over = smoothstep(0.35, 0.85, 0.5 - 0.5 * Math.cos(s.bank)), off = Math.atan2(x, z) - yaw;
    // The head turns only so far from the bow, and follows it round the rest of the way.
    const turn = yaw + clamp(Math.atan2(Math.sin(off), Math.cos(off)), -1.1, 1.1) * 0.55;
    // A tall screen has sky to spare and buttons over the deck, so it looks further down.
    const pitch = Math.atan2(y, z) * 0.68 + Math.asin(nose[1]) * 0.32 - 0.13 - 0.1 * clamp((1.3 - aspect) / 0.8, 0, 1);
    const lift = Math.tan(pitch + (0.42 - pitch) * over);
    // A paddler's hips soak up the rocking of the hull, but not a capsize: there the head goes straight with the boat.
    const up = qRotate(s.rotation, [0, 1, 0]), heel = Math.acos(clamp(Math.cos(s.bank), -1, 1));
    const body = mad(s.position, sub(up, [0, 1, 0]), 0.75 * smoothstep(0.35, 0.9, heel));
    const view = this.#person.view({ pose, body, gaze: [Math.sin(turn), lift, Math.cos(turn)], up, time: s.elapsed, aspect });
    // A little forward of the face, or the chest would swing into the picture as the bow drops.
    const eye = clear(mad(view.eye, nose, 0.06)), target = add(view.target, sub(eye, view.eye));
    this.#soak(s, eye);
    return { ...view, eye, target, heading: Math.atan2(center(s.position[2] + REACH) - center(s.position[2]), REACH) };
  }

  /** Drops run off after a soaking, and a cloud of bubbles clears after going under. */
  #soak(s: KayakFrame, eye: Vec3) {
    const dt = s.elapsed - this.#last, deep = height(eye[0], eye[2], s.elapsed) - eye[1], under = deep > 0;
    if (!(dt >= 0 && dt <= 0.3)) this.#wet = this.#fizz = 0;
    else {
      if (under && !this.#under) this.#fizz = 1;
      if (this.#air && !s.airborne) this.#wet = Math.max(this.#wet, 0.5);
      this.#wet = under ? 1 : this.#wet * Math.exp(-1.1 * dt);
      this.#fizz *= Math.exp(-4 * dt);
    }
    this.#air = s.airborne; this.#under = under; this.#last = s.elapsed;
    this.lens = this.#reduced || under ? 0 : this.#wet * 0.5;
    this.immersion = smoothstep(0, 0.1, deep) * (this.#reduced ? 0.06 : 0.09 + 0.45 * this.#fizz);
  }
}
