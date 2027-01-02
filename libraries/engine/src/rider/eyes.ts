/** Seeing a ride through the rider's own eyes, steadied the way a real neck and eyes steady it. */
import { add, clamp, cross, dot, length, mad, normalize, qAxis, qRotate, scale, sub, type Vec3 } from "../math.ts";
import type { View } from "../renderer.ts";
import { jointIndex, type Pose } from "./skeleton.ts";

/** Between the eyes, from the joint at the top of the neck. The same place in every face, before the rider's height. */
const BETWEEN: Vec3 = [0, 0.087, 0.083];
const HEAD = jointIndex("head");

export const eyesOf = (pose: Pose): Vec3 =>
  add(pose.position[HEAD]!, qRotate(pose.rotation[HEAD]!, scale(BETWEEN, pose.skeleton.height)));

/** Vertical field of view. Wide enough to keep the hands and the nose of the board in the picture on any screen. */
export const wideLens = (aspect: number) => clamp(1.5 - 0.42 * clamp((aspect - 0.5) / 1.3, 0, 1), 1.08, 1.5);

/** How a sport holds its rider's head. Rates are per second, angles in radians. */
export type Neck = {
  /** How quickly the eyes follow the head as it moves about over the body. Lower takes out more bobbing. */
  steady: number;
  /** The furthest the eyes may trail behind the head, metres. A body thrown about quickly would otherwise pass through them. */
  slack: number;
  /** How quickly the gaze turns to what the rider looks at, and the fastest it may ever turn. */
  turn: number; fastest: number;
  /** Share of the body's lean that tips the horizon, and the most it may tip. */
  lean: number; tip: number;
};
const NECK: Neck = { steady: 13, slack: Infinity, turn: 5.5, fastest: 2.6, lean: 0.35, tip: 0.2 };

export type Sight = {
  pose: Pose;
  /** A point that travels with the rider without bobbing, such as the board. Movement shared with it is never smoothed. */
  body: Vec3;
  /** The direction the rider means to look in. The head in the pose is free to do something else. */
  gaze: Vec3;
  /** The direction the rider's body stands along. */
  up?: Vec3;
  /** Any clock that runs with the picture. Going back, or a gap, is a cut. */
  time: number;
  aspect: number;
};

export class FirstPerson {
  readonly #neck: Neck; readonly #reduced: boolean;
  #last = -Infinity;
  #offset: Vec3 = [0, 0, 0]; #gaze: Vec3 = [0, 0, 1]; #roll = 0;

  constructor(reduced = false, neck: Partial<Neck> = {}) {
    this.#reduced = reduced;
    this.#neck = { ...NECK, ...neck };
  }
  cut() { this.#last = -Infinity; }

  view({ pose, body, gaze, up = [0, 1, 0], time, aspect }: Sight): View {
    const { steady, slack, turn, fastest, lean, tip } = this.#neck, dt = time - this.#last;
    const offset = sub(eyesOf(pose), body), want = normalize(gaze);
    // How far the body leans to either side of where it looks.
    const side = normalize(cross(want, [0, 1, 0])), tall = normalize(up);
    const roll = this.#reduced ? 0 : clamp(Math.atan2(dot(tall, side), Math.max(0.2, tall[1])) * lean, -tip, tip);
    if (!(dt >= 0 && dt <= 0.3)) { this.#offset = offset; this.#gaze = want; this.#roll = roll; }
    else if (dt > 0) {
      const ease = (rate: number) => 1 - Math.exp(-rate * dt);
      this.#offset = mad(this.#offset, sub(offset, this.#offset), ease(this.#reduced ? steady * 0.45 : steady));
      const behind = sub(this.#offset, offset), far = length(behind);
      if (far > slack) this.#offset = mad(offset, behind, slack / far);
      const axis = cross(this.#gaze, want), angle = Math.atan2(length(axis), dot(this.#gaze, want));
      if (angle > 1e-5) {
        const pivot = length(axis) > 1e-5 ? axis : ([0, 1, 0] as Vec3);
        this.#gaze = normalize(qRotate(qAxis(pivot, Math.min(angle * ease(turn), fastest * dt)), this.#gaze));
      }
      this.#roll += (roll - this.#roll) * ease(4);
    }
    this.#last = time;
    const eye = add(body, this.#offset), right = normalize(cross(this.#gaze, [0, 1, 0]));
    return { eye, target: add(eye, this.#gaze), up: mad([0, 1, 0], right, Math.tan(this.#roll)), fov: wideLens(aspect) };
  }
}
