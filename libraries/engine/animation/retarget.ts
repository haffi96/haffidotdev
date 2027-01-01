/**
 * Carries full-body motions from the Booca All Sports library onto this engine's riders.
 *
 *   node --experimental-strip-types animation/retarget.ts <booca-all-sports>/app/a [out.bin]
 *
 * Motions: Booca All Sports, booca.org, CC BY 4.0. Changed: retargeted to another skeleton, cut and resampled.
 * Their figure stands in a T pose, ours with its arms down. Both are metres, Y up, facing +Z with the left on +X,
 * and both boards point along +Z, so a joint's turn carries over once the two resting limbs are lined up.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { add, clamp, length, qAxis, qBetween, qConj, qMul, qNormalize, qRotate, qSlerp, scale, sub, type Quat, type Vec3 } from "../src/math.ts";
import { TURNED, UNIT } from "../src/rider/motion.ts";
import { BIND, jointIndex } from "../src/rider/skeleton.ts";

type Source = {
  clip: string; name: string;
  /** Seconds to keep. */
  from: number; to: number;
  loop?: boolean;
  /** What the pose is measured against: the way the board points, or a fixed direction that the board turns away from. */
  turns?: "board" | "travel";
  /** Measures against the slope of the board too, for clips ridden down a hill. */
  sloped?: boolean;
};
const SNOWBOARD: Source[] = [
  { clip: "sb_rutschen", name: "stand", from: 0, to: 0.5 },
  { clip: "sb_ollie", name: "ride", from: 0, to: 0.3 },
  { clip: "sb_carving", name: "carve", from: 0, to: 3, loop: true },
  { clip: "r81sx_start", name: "tuck", from: 2.2, to: 3.25, sloped: true },
  { clip: "sb_ollie", name: "pop", from: 0.36, to: 1.42 },
  { clip: "sb_ollie", name: "land", from: 1.42, to: 2.48 },
  { clip: "sb_grab", name: "method", from: 0.5, to: 2.4, turns: "travel" },
  { clip: "sb_360", name: "spin", from: 0.55, to: 1.95, sloped: true },
  { clip: "sb_rutschen", name: "brake", from: 1, to: 3.2 },
];
const FPS = 30;

/** Ours from theirs. The twist half way down their forearm is the one a sleeve should follow. */
const FROM: Record<string, string> = { hips: "Hips", spine: "Spine1", chest: "Spine2", neck: "Neck", head: "Head" };
for (const [S, theirs] of [["L", "Left"], ["R", "Right"]]) Object.assign(FROM, {
  [`clavicle${S}`]: `${theirs}Shoulder`, [`upperArm${S}`]: `${theirs}ArmTw`, [`foreArm${S}`]: `${theirs}ForeArm`, [`hand${S}`]: `${theirs}Hand`,
  [`thigh${S}`]: `${theirs}UpLeg`, [`shin${S}`]: `${theirs}Leg`, [`foot${S}`]: `${theirs}Foot`,
});
/** Limbs whose resting direction differs between the two figures, and the joint each one points at. */
const NEXT: Record<string, [ours: string, theirs: string]> = {};
for (const [S, theirs] of [["L", "Left"], ["R", "Right"]]) Object.assign(NEXT, {
  [`upperArm${S}`]: [`foreArm${S}`, `${theirs}ForeArm`], [`foreArm${S}`]: [`hand${S}`, `${theirs}Hand`], [`hand${S}`]: [`middle1${S}`, `${theirs}HandMiddle1`],
  [`thigh${S}`]: [`shin${S}`, `${theirs}Leg`], [`shin${S}`]: [`foot${S}`, `${theirs}Foot`],
});

type Node = { name: string; translation?: number[]; children?: number[] };
const readRig = (root: string) => {
  const glb = readFileSync(`${root}/muskel/muskel.glb`);
  const nodes = (JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString()).nodes as Node[]).slice(0, 66);
  const parent = nodes.map(() => -1);
  nodes.forEach((n, i) => n.children?.forEach((c) => { if (c < 66) parent[c] = i; }));
  const name = new Map(nodes.map((n, i) => [n.name.replace(/^m_/, ""), i]));
  const offset = nodes.map((n) => (n.translation ?? [0, 0, 0]) as Vec3);
  const rest: Vec3[] = [];
  const place = (i: number): Vec3 => (rest[i] ??= parent[i]! < 0 ? offset[i]! : add(place(parent[i]!), offset[i]!));
  nodes.forEach((_, i) => place(i));
  return { parent, offset, rest, at: (n: string) => name.get(n)! };
};
type Rig = ReturnType<typeof readRig>;

const readClip = (root: string, rig: Rig, key: string) => {
  const file = readFileSync(`${root}/clips/${key}.bin`), head = file.readUInt32LE(0);
  const info = JSON.parse(file.subarray(4, 4 + head).toString()) as { n: number; fps: number; frei: number[]; fest: number[]; ding: { art: string }[] };
  let at = 4 + head;
  const turn = (): Quat => { const q = [0, 2, 4, 6].map((o) => file.readInt16LE(at + o) / 32767) as Quat; at += 8; return qNormalize(q); };
  const floats = (n: number) => Array.from({ length: n }, () => { const x = file.readFloatLE(at); at += 4; return x; });
  const local = Array.from({ length: info.n }, () => rig.parent.map((): Quat => [0, 0, 0, 1]));
  for (const frame of local) for (const j of info.frei) frame[j] = turn();
  for (const j of info.fest) { const q = turn(); for (const frame of local) frame[j] = q; }
  at += (4 - ((at - 4 - head) % 4)) % 4;
  const root3 = local.map(() => floats(3) as Vec3);
  const things = info.ding.map(({ art }) => ({ art, position: local.map(() => floats(3) as Vec3), rotation: local.map(() => qNormalize(floats(4) as Quat)) }));
  const board = things.find((t) => t.art === "snowboard");
  if (!board) throw new Error(`${key} has no board.`);
  const world = local.map((frame, f) => {
    const rotation: Quat[] = [], position: Vec3[] = [];
    const go = (j: number) => {
      if (rotation[j]) return;
      const p = rig.parent[j]!;
      if (p >= 0) go(p);
      rotation[j] = p < 0 ? frame[j]! : qMul(rotation[p]!, frame[j]!);
      position[j] = p < 0 ? root3[f]! : add(position[p]!, qRotate(rotation[p]!, rig.offset[j]!));
    };
    frame.forEach((_, j) => go(j));
    return { rotation, position };
  });
  return { fps: info.fps, world, board };
};

const Y: Vec3 = [0, 1, 0];
const SOLE = 0.13;

const bake = (root: string, sources: Source[]) => {
  const rig = readRig(root);
  const legs = (at: (n: string) => Vec3, upper: string, lower: string, foot: string) => length(sub(at(upper), at(lower))) + length(sub(at(lower), at(foot)));
  const ours = legs((n) => BIND[jointIndex(n)]!, "thighL", "shinL", "footL");
  const theirs = legs((n) => rig.rest[rig.at(n)]!, "LeftUpLeg", "LeftLeg", "LeftFoot");
  const line = TURNED.map((name): Quat => {
    const next = NEXT[name];
    if (!next) return [0, 0, 0, 1];
    return qBetween(sub(BIND[jointIndex(next[0])]!, BIND[jointIndex(name)]!), sub(rig.rest[rig.at(next[1])]!, rig.rest[rig.at(FROM[name]!)]!));
  });
  const rows: number[] = [];
  const clips = sources.map(({ clip, name, from, to, loop = false, turns = "board", sloped = false }) => {
    const source = readClip(root, rig, clip);
    const count = Math.round((to - from) * FPS) + (loop ? 0 : 1);
    const first = rows.length;
    for (let i = 0; i < count; i++) {
      const t = clamp((from + i / FPS) * source.fps, 0, source.world.length - 1), a = Math.floor(t), b = Math.min(a + 1, source.world.length - 1), u = t - a;
      const mixed = (get: (f: number) => Quat) => qSlerp(get(a), get(b), u);
      const between = (get: (f: number) => Vec3) => add(scale(get(a), 1 - u), scale(get(b), u));
      const boardTurn = mixed((f) => source.board.rotation[f]!), boardAt = between((f) => source.board.position[f]!);
      const nose = qRotate(boardTurn, [0, 0, 1]);
      const heading = turns === "board" ? qAxis(Y, Math.atan2(nose[0], nose[2])) : [0, 0, 0, 1] as Quat;
      const base = sloped ? qMul(heading, qAxis([1, 0, 0], -Math.asin(clamp(nose[1], -1, 1)))) : heading;
      const own = qConj(base);
      const ankles = add(boardAt, scale(qRotate(boardTurn, Y), SOLE));
      const hips = scale(qRotate(own, sub(between((f) => source.world[f]!.position[0]!), ankles)), ours / theirs);
      rows.push(...hips.map((x) => x / UNIT), ...qMul(own, boardTurn).map((x) => x * 32767));
      TURNED.forEach((joint, k) => rows.push(...qMul(own, qMul(mixed((f) => source.world[f]!.rotation[rig.at(FROM[joint]!)]!), line[k]!)).map((x) => x * 32767)));
    }
    return { name, frames: count, loop, at: first };
  });
  return { clips, rows };
};

const [root, out = new URL("../../../apps/games/public/motion/snowboard.bin", import.meta.url).pathname] = process.argv.slice(2);
if (!root) throw new Error("Give the path of app/a in a copy of booca-all-sports.");
const { clips, rows } = bake(root, SNOWBOARD);
const head = Buffer.from(JSON.stringify({ credit: "Motions: Booca All Sports, booca.org, CC BY 4.0. Retargeted.", fps: FPS, joints: TURNED, clips }));
const pad = Buffer.alloc((4 - (head.length % 4)) % 4, 32);
const size = Buffer.alloc(4);
size.writeUInt32LE(head.length + pad.length);
writeFileSync(out, Buffer.concat([size, head, pad, Buffer.from(Int16Array.from(rows, (x) => clamp(Math.round(x), -32767, 32767)).buffer)]));
console.log(`${out}: ${clips.map((c) => `${c.name} ${c.frames}`).join(", ")}, ${Math.round(rows.length * 2 / 1024)} kB`);
