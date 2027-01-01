/** Full-body clips made by animation/retarget.ts: every joint, measured against the board's line of travel. */
import { add, clamp, dot, mad, mix3, normalize, qAxis, qMul, qRotate, qSlerp, scale, sub, type Quat, type Vec3 } from "../math.ts";
import { reach } from "./ride.ts";
import { JOINTS, type Pose } from "./skeleton.ts";

/** Joints that a clip turns. Fingers, toes and hair look after themselves. */
export const TURNED = ["hips", "spine", "chest", "neck", "head",
  ...["L", "R"].flatMap((S) => [`clavicle${S}`, `upperArm${S}`, `foreArm${S}`, `hand${S}`, `thigh${S}`, `shin${S}`, `foot${S}`])];
/** Metres per step of a stored position. */
export const UNIT = 1 / 8192;
const ROW = 7 + TURNED.length * 4;

/** A body on a board. `hips` is measured from the middle between the ankles, for a rider of height 1. */
export type Figure = { hips: Vec3; /** How the board itself sits against the line of travel. */ board: Quat; turns: Quat[] };

export const mixFigures = (a: Figure, b: Figure, t: number): Figure =>
  t <= 0 ? a : t >= 1 ? b : { hips: mix3(a.hips, b.hips, t), board: qSlerp(a.board, b.board, t), turns: a.turns.map((q, i) => qSlerp(q, b.turns[i]!, t)) };

const OTHER = TURNED.map((name) => TURNED.indexOf(name.replace(/[LR]$/, (S) => (S === "L" ? "R" : "L"))));
const flip = (q: Quat): Quat => [q[0], -q[1], -q[2], q[3]];
/** The same move by someone who leads with the other foot. */
export const mirrorFigure = ({ hips, board, turns }: Figure): Figure =>
  ({ hips: [-hips[0], hips[1], hips[2]], board: flip(board), turns: OTHER.map((i) => flip(turns[i]!)) });

type Entry = { name: string; frames: number; loop: boolean; at: number };
export class Motions {
  readonly #rows: Int16Array;
  readonly #clips: Map<string, Entry>;
  readonly fps: number;

  constructor(file: ArrayBuffer) {
    const size = new DataView(file).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, size))) as { fps: number; joints: string[]; clips: Entry[] };
    if (head.joints.join() !== TURNED.join()) throw new Error("These motions were made for another skeleton.");
    this.#rows = new Int16Array(file, 4 + size);
    this.#clips = new Map(head.clips.map((c) => [c.name, c]));
    this.fps = head.fps;
  }
  static async load(url: string) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load the motions (${response.status}).`);
    return new Motions(await response.arrayBuffer());
  }

  #clip(name: string) {
    const clip = this.#clips.get(name);
    if (!clip) throw new Error(`No motion called ${name}.`);
    return clip;
  }
  /** Seconds from the first frame to the last, or back round to the first. */
  duration(name: string) {
    const { frames, loop } = this.#clip(name);
    return (loop ? frames : frames - 1) / this.fps;
  }

  #row({ at }: Entry, frame: number): Figure {
    const r = this.#rows, o = at + frame * ROW;
    const turn = (i: number): Quat => [r[i]! / 32767, r[i + 1]! / 32767, r[i + 2]! / 32767, r[i + 3]! / 32767];
    return { hips: [r[o]! * UNIT, r[o + 1]! * UNIT, r[o + 2]! * UNIT], board: turn(o + 3), turns: TURNED.map((_, k) => turn(o + 7 + k * 4)) };
  }
  /** The pose at a time. Loops go round, others hold their first and last frames. */
  sample(name: string, time: number): Figure {
    const clip = this.#clip(name), n = clip.frames;
    const f = clip.loop ? (((time * this.fps) % n) + n) % n : clamp(time * this.fps, 0, n - 1);
    const a = Math.floor(f) % n, b = clip.loop ? (a + 1) % n : Math.min(a + 1, n - 1);
    return mixFigures(this.#row(clip, a), this.#row(clip, b), f - Math.floor(f));
  }
}

const TORSO_AND_ARMS = TURNED.flatMap((name, k): [joint: number, turn: number][] => (/^(thigh|shin|foot)/.test(name) ? [] : [[JOINTS.indexOf(name), k]]));
const LEGS = ["L", "R"].map((S) => ({
  side: S as "L" | "R", thigh: JOINTS.indexOf(`thigh${S}`), shin: JOINTS.indexOf(`shin${S}`), foot: JOINTS.indexOf(`foot${S}`), toes: JOINTS.indexOf(`toes${S}`),
  turns: [TURNED.indexOf(`thigh${S}`), TURNED.indexOf(`shin${S}`)] as const,
}));
const HIPS = JOINTS.indexOf("hips");

export type Place = { position: Vec3; rotation: Quat };
/** Puts a figure on a rider whose ankles are held, as by bindings. `from` is the middle between the ankles and the line of
 * travel the figure is measured against. The legs keep the clip's knees but always reach the ankles, whoever's legs they are. */
export const strapIn = (pose: Pose, figure: Figure, from: Place, ankles: Record<"L" | "R", Place>) => {
  const { height } = pose.skeleton, turn = (k: number) => qMul(from.rotation, figure.turns[k]!);
  pose.position[HIPS] = add(from.position, qRotate(from.rotation, scale(figure.hips, height)));
  for (const [joint, k] of TORSO_AND_ARMS) pose.set(joint, turn(k));
  for (const { side, thigh, shin, foot, toes, turns } of LEGS) {
    pose.set(thigh, turn(turns[0])); pose.set(shin, turn(turns[1])); pose.follow(foot);
    const line = normalize(sub(pose.position[foot]!, pose.position[thigh]!)), bent = sub(pose.position[shin]!, pose.position[thigh]!);
    // Where the clip's knee points, and where the toes do in case the leg is straight.
    const knee = normalize(add(mad(bent, line, -dot(bent, line)), scale(qRotate(ankles[side].rotation, [0, 0, 1]), 0.03)));
    reach(pose, thigh, shin, foot, ankles[side].position, knee, [0, 0, 1]);
    pose.position[foot] = ankles[side].position;
    pose.rotation[foot] = ankles[side].rotation;
    pose.bend(toes, [0, 0, 0, 1]);
  }
  curl(pose, 0.5);
};

const FINGERS = JOINTS.flatMap((name, i): [number, number][] => (/^(index|middle|ring|little)/.test(name) ? [[i, name.endsWith("L") ? -1 : 1]] : []));
/** Closes the hands by an angle at every knuckle. */
export const curl = (pose: Pose, angle: number) => {
  for (const [joint, way] of FINGERS) pose.bend(joint, qAxis([0, 0, 1], way * angle));
  for (const name of ["thumb1L", "thumb2L", "thumb1R", "thumb2R"]) pose.bend(JOINTS.indexOf(name), [0, 0, 0, 1]);
};
