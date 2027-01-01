/**
 * A loose body, for when the rider has come off: in the sea, or down a slope.
 *
 * Joints are weights joined by rigid bones. Braces keep the torso a torso, limits stop knees and elbows folding the
 * wrong way, and tiring muscles pull towards the last stance. Water carries, floats and slows each part on its own, so
 * the wave decides how the fall goes. Snow stops a part and drags on it, and the boots stay strapped to the board.
 */
import { add, clamp, cross, dot, length, mad, mix3, normalize, qAxis, qBasis, qConj, qRotate, qSlerp, scale, sub, type Quat, type Vec3 } from "../math.ts";
import { limb } from "../rider/ride.ts";
import { JOINTS, type Pose } from "../rider/skeleton.ts";
import { surfacePoint, type Breaker, type SurfacePoint } from "../surface/breaker.ts";

/** Joint, weight in kilograms, and how much water it moves. */
const PARTS: [name: string, mass: number, drag: number][] = [
  ["hips", 11, 1], ["spine", 8, 0.9], ["chest", 11, 1], ["neck", 3, 0.5], ["head", 5, 0.8],
  ["upperArmL", 2.6, 0.7], ["foreArmL", 1.8, 0.8], ["handL", 0.9, 1.2], ["upperArmR", 2.6, 0.7], ["foreArmR", 1.8, 0.8], ["handR", 0.9, 1.2],
  ["thighL", 5, 0.8], ["shinL", 4, 0.9], ["footL", 1.6, 1.2], ["thighR", 5, 0.8], ["shinR", 4, 0.9], ["footR", 1.6, 1.2],
];
const at = (name: string) => PARTS.findIndex(([n]) => n === name);
const joint = (name: string) => JOINTS.indexOf(name);
const RIGID: [string, string][] = [
  ["hips", "spine"], ["spine", "chest"], ["chest", "neck"], ["neck", "head"], ["hips", "thighL"], ["hips", "thighR"], ["thighL", "thighR"],
  ["thighL", "spine"], ["thighR", "spine"], ["chest", "upperArmL"], ["chest", "upperArmR"], ["upperArmL", "upperArmR"], ["neck", "upperArmL"], ["neck", "upperArmR"],
  ["upperArmL", "foreArmL"], ["foreArmL", "handL"], ["upperArmR", "foreArmR"], ["foreArmR", "handR"],
  ["thighL", "shinL"], ["shinL", "footL"], ["thighR", "shinR"], ["shinR", "footR"],
];
/** Never closer than this share of the straight distance: folded joints, and limbs that would pass through the body. */
const APART: [string, string, number][] = [
  ["hips", "chest", 0.9], ["spine", "neck", 0.9], ["chest", "head", 0.86], ["thighL", "chest", 0.82], ["thighR", "chest", 0.82],
  ["thighL", "upperArmR", 0.84], ["thighR", "upperArmL", 0.84],
  ["thighL", "footL", 0.4], ["thighR", "footR", 0.4], ["upperArmL", "handL", 0.34], ["upperArmR", "handR", 0.34],
];
const CLEAR: [string, string, number][] = [
  ["shinL", "shinR", 0.13], ["footL", "footR", 0.13], ["foreArmL", "spine", 0.2], ["foreArmR", "spine", 0.2], ["handL", "chest", 0.2], ["handR", "chest", 0.2],
  ["handL", "hips", 0.18], ["handR", "hips", 0.18], ["shinL", "chest", 0.26], ["shinR", "chest", 0.26], ["handL", "head", 0.16], ["handR", "head", 0.16],
];
const GRAVITY = 9.81;

abstract class Ragdoll {
  readonly position: Vec3[];
  readonly velocity: Vec3[];
  readonly #rest: Vec3[];
  readonly #links: { a: number; b: number; from: number; to: number }[];
  #age = 0;
  /** Parts that hit the water or the ground in the last step, for spray. */
  readonly hits: { at: Vec3; speed: number }[] = [];

  /** Starts from a pose, each joint moving at `velocity`. `fixed` keeps pairs of joints a set distance apart. */
  constructor(pose: Pose, velocity: (p: Vec3, name: string) => Vec3, fixed: [a: string, b: string, metres: number][] = []) {
    const { bind } = pose.skeleton;
    this.position = PARTS.map(([name]) => [...pose.position[joint(name)]!] as Vec3);
    this.velocity = this.position.map((p, i) => velocity(p, PARTS[i]![0]));
    const local = qConj(pose.rotation[joint("hips")]!);
    this.#rest = this.position.map((p) => qRotate(local, sub(p, this.position[0]!)));
    const apart = (a: string, b: string) => length(sub(bind[joint(a)]!, bind[joint(b)]!));
    this.#links = [
      ...RIGID.map(([a, b]) => ({ a: at(a), b: at(b), from: apart(a, b), to: apart(a, b) })),
      ...APART.map(([a, b, share]) => ({ a: at(a), b: at(b), from: apart(a, b) * share, to: apart(a, b) * 1.02 })),
      ...CLEAR.map(([a, b, d]) => ({ a: at(a), b: at(b), from: d, to: 9 })),
      ...fixed.map(([a, b, d]) => ({ a: at(a), b: at(b), from: d, to: d })),
    ];
  }

  /** Changes each part's speed by what it touches, given where the last stance would have it. */
  protected abstract push(dt: number, home: (part: number) => Vec3, effort: number): void;
  /** Moves parts out of whatever they may not enter. */
  protected settle() {}

  get middle() { return this.position[2]!; }

  /** Moves on by `dt`. */
  step(dt: number) {
    this.#age += dt;
    this.hits.length = 0;
    const turn = this.#frame();
    // Fright, then tiredness: the pull towards the last stance fades within a second or two.
    const effort = 70 * Math.exp(-this.#age * 1.8) + 9;
    this.push(dt, (i) => add(this.position[0]!, qRotate(turn, this.#rest[i]!)), effort);
    const was = this.position.map((p) => p);
    for (let i = 0; i < PARTS.length; i++) this.position[i] = mad(this.position[i]!, this.velocity[i]!, dt);
    for (let k = 0; k < 7; k++) {
      for (const { a, b, from, to } of this.#links) {
        const d = sub(this.position[b]!, this.position[a]!);
        const l = length(d) || 1e-4;
        const want = clamp(l, from, to);
        if (want === l) continue;
        const ma = 1 / PARTS[a]![1];
        const mb = 1 / PARTS[b]![1];
        const move = (l - want) / l / (ma + mb);
        this.position[a] = mad(this.position[a]!, d, move * ma);
        this.position[b] = mad(this.position[b]!, d, -move * mb);
      }
      this.#hinges();
      this.settle();
    }
    for (let i = 0; i < PARTS.length; i++) this.velocity[i] = scale(sub(this.position[i]!, was[i]!), 1 / dt);
  }

  /** Which way the hips face. */
  #frame() {
    const g = (name: string) => this.position[at(name)]!;
    const x = normalize(sub(g("thighL"), g("thighR")));
    const y0 = sub(g("spine"), g("hips"));
    const y = normalize(mad(y0, x, -dot(y0, x)));
    return qBasis(x, y, cross(x, y));
  }
  #chest() {
    const g = (name: string) => this.position[at(name)]!;
    const x = normalize(sub(g("upperArmL"), g("upperArmR")));
    const y0 = sub(g("neck"), g("spine"));
    const y = normalize(mad(y0, x, -dot(y0, x)));
    return qBasis(x, y, cross(x, y));
  }

  /** Knees bend forwards and elbows backwards. */
  #hinges() {
    const hips = this.#frame();
    const chest = this.#chest();
    for (const [root, mid, end, way] of HINGES) {
      const [a, m, b] = [this.position[root]!, this.position[mid]!, this.position[end]!];
      const ahead = qRotate(way > 0 ? hips : chest, [0, 0, way]);
      const line = normalize(sub(b, a));
      const side = normalize(mad(ahead, line, -dot(ahead, line)));
      const bend = dot(sub(m, a), side);
      if (bend > 0.015) continue;
      const push = 0.015 - bend;
      this.position[mid] = mad(m, side, push * 0.6);
      this.position[root] = mad(a, side, -push * 0.1);
      this.position[end] = mad(b, side, -push * 0.3);
    }
  }

  /** Puts the skeleton where the body is. */
  write(pose: Pose) {
    const g = (name: string) => this.position[at(name)]!;
    const J = joint;
    const hips = this.#frame();
    const chest = this.#chest();
    pose.position[J("hips")] = [...g("hips")];
    pose.rotation[J("hips")] = hips;
    pose.set(J("spine"), qSlerp(hips, chest, 0.5));
    pose.set(J("chest"), chest);
    const head = normalize(mad(sub(g("head"), g("neck")), qRotate(chest, [0, 0, 1]), 0.02));
    const hx = normalize(cross(head, qRotate(chest, [0, 0, 1])));
    const nod = qBasis(hx, head, cross(hx, head));
    pose.set(J("neck"), qSlerp(chest, nod, 0.6));
    pose.set(J("head"), nod);
    for (const S of ["L", "R"] as const) {
      const m = S === "L" ? 1 : -1;
      const bend = (root: string, mid: string, end: string, fallback: Vec3) => {
        const line = normalize(sub(g(end), g(root)));
        const out = sub(g(mid), g(root));
        return normalize(add(mad(out, line, -dot(out, line)), scale(fallback, 0.02)));
      };
      pose.set(J(`clavicle${S}`), chest);
      pose.follow(J(`upperArm${S}`));
      limb(pose, J(`upperArm${S}`), J(`foreArm${S}`), J(`hand${S}`), g(`foreArm${S}`), g(`hand${S}`), bend(`upperArm${S}`, `foreArm${S}`, `hand${S}`, qRotate(chest, [0, 0, -1])), [-0.1 * m, 0, -1]);
      pose.follow(J(`thigh${S}`));
      limb(pose, J(`thigh${S}`), J(`shin${S}`), J(`foot${S}`), g(`shin${S}`), g(`foot${S}`), bend(`thigh${S}`, `shin${S}`, `foot${S}`, qRotate(hips, [0, 0, 1])), [0, 0, 1]);
      // Hands and feet hang on from the limb they belong to.
      pose.set(J(`hand${S}`), pose.rotation[J(`foreArm${S}`)]!);
      pose.set(J(`foot${S}`), pose.rotation[J(`shin${S}`)]!);
    }
    FINGERS.forEach(([i, bend]) => pose.bend(i, bend));
  }
}

/** In the sea. Call `wave.setTime` before each step. */
export class Body extends Ragdoll {
  readonly #wave: Breaker;
  readonly #near: SurfacePoint[];
  /** Share of the body under water. */
  sunk = 0;

  constructor(wave: Breaker, pose: Pose, u: number, velocity: (p: Vec3, name: string) => Vec3) {
    super(pose, velocity);
    this.#wave = wave;
    this.#near = PARTS.map(() => ({ ...surfacePoint(), u }));
  }
  protected push(dt: number, home: (part: number) => Vec3, effort: number) {
    let sunk = 0;
    PARTS.forEach(([, mass, drag], i) => {
      const p = this.position[i]!;
      const s = this.#near[i]!;
      const before = s.u;
      this.#wave.nearest(p, s);
      if (Math.abs(s.u - before) > 8) s.u = before;
      const d = clamp(-dot(sub(p, s.position), s.normal), -1, 1.2);
      let v = this.velocity[i]!;
      v = mad(v, sub(home(i), p), effort * dt);
      const wet = clamp(d / 0.12 + 0.5, 0, 1);
      sunk += wet / PARTS.length;
      const rel = sub(v, s.flow);
      const speed = length(rel);
      if (wet > 0.3 && d < 0.2 && dot(rel, s.normal) < -3) this.hits.push({ at: [...s.position], speed });
      const slow = 1 - Math.exp(-dt * wet * drag * (1.2 + speed * (3.4 / Math.sqrt(mass))));
      v = mad(v, rel, -slow);
      // A body barely floats at the surface, and a wetsuit full of air brings it back up from below.
      this.velocity[i] = add(v, add([0, -GRAVITY * dt, 0], scale(mix3(s.normal, [0, 1, 0], 0.5), GRAVITY * (1.25 * wet + 5 * Math.max(0, d - 0.15)) * dt)));
    });
    this.sunk = sunk;
  }
}

/** How thick the body is round each joint, metres. */
const GIRTH = PARTS.map(([name]) => (/hips|chest|spine/.test(name) ? 0.13 : /head/.test(name) ? 0.14 : /foot/.test(name) ? 0.1 : /thigh/.test(name) ? 0.09 : 0.06));
type Slope = { height(x: number, z: number): number; normal(x: number, z: number): Vec3 };

/** Down a snowy slope, with both boots strapped to one board. */
export class Tumble extends Ragdoll {
  readonly #slope: Slope;
  /** Where the fall is headed, if something else decides that. */
  pull: Vec3 | undefined;

  constructor(slope: Slope, pose: Pose, velocity: (p: Vec3, name: string) => Vec3, /** Between the boots, metres. */ stance: number) {
    super(pose, velocity, [["footL", "footR", stance]]);
    this.#slope = slope;
  }
  protected push(dt: number, home: (part: number) => Vec3, effort: number) {
    PARTS.forEach((_, i) => {
      const p = this.position[i]!, n = this.#slope.normal(p[0], p[2]);
      let v = mad(add(this.velocity[i]!, [0, -GRAVITY * dt, 0]), sub(home(i), p), effort * 1.4 * dt);
      if (this.pull) v = mad(v, sub(this.pull, this.position[0]!), 9 * dt);
      if ((p[1] - this.#slope.height(p[0], p[2])) * n[1] < GIRTH[i]! + 0.01) {
        const into = dot(v, n);
        if (into < -2.2) this.hits.push({ at: [...p], speed: -into });
        // Snow gives a little, holds on to what digs into it and lets the rest slide.
        const along = mad(v, n, -into), speed = length(along);
        v = mad(scale(along, Math.max(0, 1 - (0.42 * GRAVITY * dt + Math.max(0, -into) * 0.18) / Math.max(speed, 0.01))), n, Math.max(0, into));
      }
      this.velocity[i] = scale(v, 1 - 0.25 * dt);
    });
  }
  protected override settle() {
    this.position.forEach((p, i) => {
      const low = this.#slope.height(p[0], p[2]) + GIRTH[i]! * 0.85;
      if (p[1] < low) p[1] = low;
    });
  }
  /** Where the board is: under the boots, square to the shins. */
  board(sole: number): { position: Vec3; rotation: Quat } {
    const g = (name: string) => this.position[at(name)]!;
    const z = normalize(sub(g("footL"), g("footR")));
    const shins = sub(add(g("shinL"), g("shinR")), add(g("footL"), g("footR")));
    const y = normalize(mad(shins, z, -dot(shins, z)));
    return { position: mad(scale(add(g("footL"), g("footR")), 0.5), y, -sole), rotation: qBasis(cross(y, z), y, z) };
  }
}

/** Relaxed hands and feet. */
const FINGERS: [joint: number, bend: Quat][] = JOINTS.flatMap((name, i): [number, Quat][] => {
  const m = name.endsWith("L") ? 1 : -1;
  if (/^(index|middle|ring|little)/.test(name)) return [[i, qAxis([0, 0, 1], -m * 0.42)]];
  if (/^thumb/.test(name)) return [[i, [0, 0, 0, 1]]];
  return /^toes/.test(name) ? [[i, qAxis([1, 0, 0], 0.3)]] : [];
});
const HINGES: [number, number, number, 1 | -1][] = [
  [at("thighL"), at("shinL"), at("footL"), 1], [at("thighR"), at("shinR"), at("footR"), 1],
  [at("upperArmL"), at("foreArmL"), at("handL"), -1], [at("upperArmR"), at("foreArmR"), at("handR"), -1],
];
