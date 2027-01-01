/** Turns a character into a skinned rider. Runs at build time. */
import { add, clamp, cross, dot, length, lerp, normalize, qAxis, qBasis, scale, smoothstep, sub, type Vec3 } from "../math.ts";
import { comb, type Strands } from "./strands.ts";
import { sculptFace } from "./face.ts";
import { EYE, EYE_RADIUS, FACE, HAIR, OUTFIT, PART } from "./landmarks.ts";
import type { Character } from "./cast.ts";
import { cone, ellipsoid, mesh, Solid, type RawMesh, type Shape } from "./sdf.ts";
import { simplify } from "./simplify.ts";
import { jointIndex, JOINTS, PARENT, skeletonFor } from "./skeleton.ts";

/** What each vertex belongs to. The shader paints each part from its bind-pose position. */
export type RiderMesh = {
  /** x, y, z per vertex. */
  positions: Float32Array<ArrayBuffer>;
  normals: Float32Array<ArrayBuffer>;
  joints: Uint8Array<ArrayBuffer>;
  weights: Uint8Array<ArrayBuffer>;
  /** Part, and light reaching it past the rest of the body, 0 to 255. */
  paint: Uint8Array<ArrayBuffer>;
  indices: Uint32Array<ArrayBuffer>;
  /** Hair, brows and lashes. */
  strands?: Strands;
};

// Everything below is sculpted at the shared skeleton's size, then scaled to the character's height at the end.
let bind: Vec3[] = [];
const at = (name: string) => bind[jointIndex(name)]!;
const mid = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const sides = [[1, "L"], [-1, "R"]] as const;

/** A muscle: thin where it starts, full in the middle, thin where it ends. */
const belly = (a: Vec3, b: Vec3, start: number, full: number, end: number, peak = 0.5) => {
  const m = mid(a, b, peak);
  return [cone(a, m, start, full), cone(m, b, full, end)] as const;
};

/** Smooth noise, -1 to 1. */
const ripple = (x: number, y: number, z: number) => {
  const hash = (i: number, j: number, k: number) => {
    let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
  };
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [u, v, w] = [ease(x - i), ease(y - j), ease(z - k)];
  const line = (b: number, c: number) => lerp(hash(i, b, c), hash(i + 1, b, c), u);
  return lerp(lerp(line(j, k), line(j + 1, k), v), lerp(line(j, k + 1), line(j + 1, k + 1), v), w);
};
/** Cloth creases: rounded ridges with sharper valleys. */
const crease = (v: number) => 1 - 2 * Math.abs(v) ** 0.7;

const torsoAndLimbs = (character: Character) => {
  const { build: b, figure, outfit } = character;
  const s = new Solid();
  const w = b.waist;
  const h = b.hips;
  const c = b.chest;
  const man = figure === "man";
  // Pelvis, belly and rib cage.
  s.add("hips", 0.05,
    ellipsoid([0, 0.945, -0.006], [0.136 * h, 0.092, 0.094]),
    ellipsoid([0, 1.022, 0.004], [0.12 * w, 0.085, 0.082]));
  s.add("spine", 0.055, ellipsoid([0, 1.115, 0.002], [0.11 * w, 0.1, 0.078 * (man ? 1.06 : 1)]));
  s.add("chest", 0.055,
    ellipsoid([0, 1.25, -0.008], [0.13 * c, 0.13, 0.092 * (man ? 1.08 : 1)]),
    ellipsoid([0, 1.345, -0.024], [0.132 * c, 0.082, 0.076 * (man ? 1.12 : 1)]));
  neckShapes(s, character);
  for (const [m, S] of sides) {
    const p = (x: number, y: number, z: number): Vec3 => [x * m, y, z];
    const out = b.shoulders;
    // Seat, hip bone, and the oblique that runs up to the ribs.
    s.add("hips", 0.035, ellipsoid(p(0.066 * h, 0.9, -0.052), man ? [0.07, 0.074, 0.062] : [0.076, 0.08, 0.074]));
    s.add("hips", 0.03, ellipsoid(p(0.108 * h, 0.985, 0.018), [0.022, 0.03, 0.03]));
    s.add("spine", 0.03, cone(p(0.098 * w, 1.03, 0.008), p(0.108 * c, 1.16, 0.0), 0.034, 0.03));
    // Collar bone, slope of the neck, shoulder blade, lats, spinal muscles, chest.
    s.add(`clavicle${S}`, 0.014, cone(p(0.02, 1.4, 0.036), p(0.08 + out * 0.6, 1.418, 0.022), 0.009, 0.0085), cone(p(0.08 + out * 0.6, 1.418, 0.022), p(0.14 + out, 1.43, -0.004), 0.0085, 0.011));
    s.add("chest", 0.024, cone(p(0.052 * c, 1.36, -0.088), p(0.078 * c, 1.262, -0.084), 0.024, 0.017), cone(p(0.05 * c, 1.366, -0.088), p(0.132 + out, 1.408, -0.052), 0.016, 0.018));
    s.add("chest", 0.035, cone(p(0.07 * c, 1.34, -0.066), p(0.138 + out, 1.388, -0.036), 0.03, 0.028));
    s.add("chest", 0.035, ...belly(p(0.128 * c + out * 0.5, 1.335, -0.045), p(0.084 * w, 1.09, -0.052), 0.034, 0.036 * (man ? 1.1 : 0.9), 0.02, 0.35));
    s.add("spine", 0.022, cone(p(0.03, 1.3, -0.092), p(0.032, 1.07, -0.074), 0.02, 0.024), cone(p(0.032, 1.07, -0.074), p(0.034, 0.98, -0.072), 0.024, 0.02));
    if (man) {
      s.add("chest", 0.018, ellipsoid(p(0.064, 1.318, 0.056), [0.066, 0.046, 0.03]), cone(p(0.075, 1.33, 0.05), p(0.142 + out, 1.372, 0.012), 0.034, 0.02));
      // Six blocks and the ridge of muscle over the ribs, soft enough to read through a vest.
      for (const [y, q] of [[1.215, 0.026], [1.165, 0.026], [1.112, 0.027]] as const) s.add("spine", 0.013, ellipsoid(p(0.031, y, 0.066), [q, 0.021, 0.019]));
      s.add("spine", 0.02, cone(p(0.027, 1.06, 0.066), p(0.02, 0.965, 0.074), 0.024, 0.02));
    } else {
      s.add("chest", 0.03, ellipsoid(p(0.063, 1.29, 0.055), [0.056, 0.053, 0.046]));
      s.add("spine", 0.03, cone(p(0.032, 1.21, 0.05), p(0.028, 1.02, 0.058), 0.028, 0.026));
    }

    const shoulder = at(`upperArm${S}`);
    const elbow = at(`foreArm${S}`);
    const wrist = at(`hand${S}`);
    const k = b.arms;
    const u = b.muscle;
    // Along the arm; `o` is out from the body, `z` towards the thumb.
    const arm = (t: number, o: number, z: number) => add(mid(shoulder, elbow, t), p(0.75 * o, 0.66 * o, z));
    const fore = (t: number, o: number, z: number) => add(mid(elbow, wrist, t), p(0.75 * o, 0.66 * o, z));
    s.add(`upperArm${S}`, 0.03, ellipsoid(add(shoulder, p(0.004, -0.004, -0.001)), [0.042 * k, 0.045 * Math.sqrt(k), 0.043 * k]));
    s.add(`upperArm${S}`, 0.024, cone(arm(0.05, 0, 0), arm(0.98, 0, 0), 0.036 * k, 0.027 * k));
    // Deltoid: three heads that meet half way down the arm.
    s.add(`upperArm${S}`, 0.012,
      ...belly(arm(-0.02, 0.012, 0.022), arm(0.52, 0.017, 0.008), 0.022 * k, 0.027 * k * u, 0.01, 0.4),
      ...belly(arm(-0.04, 0.02, 0), arm(0.56, 0.02, 0.002), 0.024 * k, 0.029 * k * u, 0.01, 0.42),
      ...belly(arm(0.0, 0.012, -0.022), arm(0.5, 0.017, -0.006), 0.02 * k, 0.025 * k * u, 0.01, 0.4));
    // Biceps in front, triceps behind with its horseshoe above the elbow.
    s.add(`upperArm${S}`, 0.011, ...belly(arm(0.3, -0.004, 0.016), arm(0.94, -0.003, 0.015), 0.016 * k, 0.0265 * k * u, 0.01, 0.52));
    s.add(`upperArm${S}`, 0.011,
      ...belly(arm(0.22, 0.008, -0.016), arm(0.86, 0.009, -0.014), 0.018 * k, 0.0255 * k * u, 0.011, 0.45),
      ...belly(arm(0.2, -0.01, -0.015), arm(0.88, -0.006, -0.015), 0.018 * k, 0.0235 * k * u, 0.01, 0.5));
    // Elbow, then the two masses of the forearm that slim to the wrist.
    s.add(`foreArm${S}`, 0.014, ellipsoid(fore(0.0, 0.004, -0.021), [0.013 * k, 0.015 * k, 0.012 * k]));
    s.add(`foreArm${S}`, 0.02, cone(fore(-0.02, 0, 0), fore(0.5, 0, 0), 0.0285 * k, 0.027 * k));
    s.add(`foreArm${S}`, 0.024, cone(fore(0.18, 0, 0), fore(1, 0, 0), 0.031 * k, 0.021 * b.hands));
    s.add(`foreArm${S}`, 0.012,
      ...belly(add(arm(0.82, 0.008, 0.012), [0, 0, 0]), fore(0.62, 0.006, 0.013), 0.011 * k, 0.0215 * k * u, 0.01, 0.48),
      ...belly(fore(0.02, -0.012, 0.004), fore(0.66, -0.007, 0.002), 0.014 * k, 0.0235 * k * u, 0.011, 0.38),
      ...belly(fore(0.04, 0.008, -0.013), fore(0.7, 0.006, -0.008), 0.013 * k, 0.0205 * k * u, 0.01, 0.38));
    s.add(`foreArm${S}`, 0.008, ellipsoid(fore(0.95, 0.011, -0.013), [0.0085, 0.0085, 0.0085]));

    const hip = at(`thigh${S}`);
    const knee = at(`shin${S}`);
    const t = b.legs;
    const leg = (q: number, x: number, z: number) => add(mid(hip, knee, q), p(x, 0, z));
    s.add(`thigh${S}`, 0.045, cone(leg(0.04, 0.0, -0.004), leg(0.97, 0, 0), 0.077 * t, 0.044 * t));
    // Front of the thigh in three parts, the inner one a teardrop over the knee.
    s.add(`thigh${S}`, 0.02,
      ...belly(leg(0.1, 0.012, 0.034), leg(0.9, 0.003, 0.022), 0.034 * t, 0.045 * t * u, 0.019 * t, 0.42),
      ...belly(leg(0.14, 0.036, 0.008), leg(0.9, 0.022, 0.016), 0.034 * t, 0.043 * t * u, 0.016 * t, 0.45));
    s.add(`thigh${S}`, 0.013, ...belly(leg(0.52, -0.02, 0.022), leg(0.97, -0.021, 0.02), 0.022 * t, 0.0295 * t * u, 0.014 * t, 0.62));
    // Inner thigh and the two cords at the back.
    s.add(`thigh${S}`, 0.03, cone(leg(0.04, -0.022, -0.006), leg(0.5, -0.02, -0.006), 0.05 * t, 0.034 * t));
    s.add(`thigh${S}`, 0.016,
      ...belly(leg(0.14, 0.022, -0.034), leg(1.02, 0.024, -0.024), 0.03 * t, 0.037 * t * u, 0.0095 * t, 0.42),
      ...belly(leg(0.14, -0.014, -0.036), leg(1.02, -0.022, -0.024), 0.03 * t, 0.037 * t * u, 0.0095 * t, 0.42));
    // Knee cap, the tendon under it, and the hollow behind.
    s.add(`shin${S}`, 0.016, cone(leg(0.97, 0, 0), leg(1.03, 0, 0), 0.043 * t, 0.042 * t));
    s.add(`shin${S}`, 0.011, ellipsoid(add(knee, p(0, 0.012, 0.037)), [0.021 * t, 0.025 * t, 0.012]));
    ankleShapes(s, m, S, t, b.muscle);
    s.carve(0.016, ellipsoid(add(knee, p(0, 0.004, -0.062)), [0.013, 0.036, 0.014]));
  }
  // Spine groove, and the line down the middle of the belly.
  s.carve(0.024, cone([0, 1.03, -0.104], [0, 1.36, -0.122 - (man ? 0.008 : 0)], 0.011, 0.011));
  if (outfit === "boardshorts") {
    // Loose legs that hang clear of the thigh in long soft folds and end in a clean hem.
    const { hem } = OUTFIT.boardshorts;
    for (const [m, S] of sides) {
      const hip = at(`thigh${S}`);
      const leg = cone([hip[0] + 0.004 * m, 0.9, -0.004], [0.108 * m, 0.56, 0.004], 0.096, 0.091);
      const cut: Shape["distance"] = (x, y, z) => {
        const loose = smoothstep(0.86, 0.6, y);
        const round = Math.atan2(z, x - 0.105 * m);
        const hang = Math.sin(round * 5 + 1 + 1.4 * ripple(round * 1.3, y * 7, m)) * 0.0032 + Math.sin(round * 9 + y * 11) * 0.0014;
        return Math.max(leg(x, y, z) - hang * loose, hem - y);
      };
      s.add(`thigh${S}`, 0.008, cut);
    }
  }
  const { waist } = OUTFIT[outfit];
  s.offset = (x, y, z) => {
    const q: Vec3 = [x, y, z];
    const cover = smoothstep(0.002, -0.009, bare(q, b.shoulders, outfit));
    if (cover <= 0) return 0;
    // Cloth gathers where the body bends: round the waist, in the groin, under the arms.
    const side = Math.abs(x);
    const onLeg = waist && y < waist;
    const bend = 0.95 * Math.exp(-(((y - 1.075) / 0.075) ** 2)) + 0.75 * Math.exp(-(((y - 0.9 + side * 0.35) / 0.045) ** 2))
      + 0.85 * Math.exp(-((((side - 0.125 - b.shoulders) / 0.05) ** 2) + (((y - 1.35) / 0.06) ** 2)));
    const slack = waist ? 1.1 : 0.8;
    const drift = ripple(x * 11, y * 9, z * 11) * 1.1;
    const fold = crease(ripple(x * 7 + 3, y * 34 + side * 16 + drift, z * 7)) * 0.0019 * Math.min(1, bend) * slack
      + (waist ? crease(ripple(x * 16, y * 8 + drift, z * 16 + 5)) * 0.0014 * smoothstep(1.3, 1.0, y) : 0);
    // A vest hangs over the waistband.
    const over = waist ? 0.007 * smoothstep(waist + 0.09, waist + 0.01, y) * smoothstep(waist - 0.008, waist + 0.004, y) : 0;
    // A rolled band at every edge.
    const band = 0.0012 * smoothstep(-0.018, -0.014, bare(q, b.shoulders, outfit));
    return cover * (0.0032 + over + band + (onLeg ? fold * 0.6 : fold));
  };
  return s;
};

/** How far a bind-pose point is outside the clothes, metres. Negative where they cover it. */
const bare = (p: Vec3, shoulders: number, outfit: Character["outfit"]) => {
  const { hem, sleeve, collar } = OUTFIT[outfit];
  const x = Math.abs(p[0]);
  const dx = x - 0.158 - shoulders;
  const dy = p[1] - 1.412;
  const onArm = Math.abs(dx * 0.75 + dy * 0.66) < 0.08;
  return Math.max(
    // The neckline is a round opening about the neck.
    collar - Math.hypot(x, Math.min(0, p[1] - 1.472), p[2] + 0.008),
    hem - (outfit === "springsuit" ? (x - 0.1) * 0.15 : 0) - p[1],
    onArm ? dx * 0.66 - dy * 0.75 - sleeve : -1,
  );
};

/** The body and the feet are separate meshes that meet here, so both are built from the same shapes. */
const ankleShapes = (s: Solid, m: 1 | -1, S: "L" | "R", t: number, muscle: number) => {
  const knee = at(`shin${S}`);
  const ankle = at(`foot${S}`);
  const p = (x: number, y: number, z: number): Vec3 => add(ankle, [x * m, y, z]);
  const off = (x: number, y: number, z: number): Vec3 => [x * m, y, z];
  s.add(`shin${S}`, 0.026, cone(mid(knee, ankle, 0), mid(knee, ankle, 0.97), 0.037 * t, 0.0235 * t));
  // Shin bone and the muscle beside it.
  s.add(`shin${S}`, 0.014,
    cone(add(mid(knee, ankle, 0.02), off(-0.002, 0, 0.026)), add(mid(knee, ankle, 0.2), off(-0.004, 0, 0.022)), 0.0135 * t, 0.0165 * t),
    cone(add(mid(knee, ankle, 0.2), off(-0.004, 0, 0.022)), add(mid(knee, ankle, 0.94), off(-0.002, 0, 0.007)), 0.0165 * t, 0.0165 * t),
    ...belly(add(mid(knee, ankle, 0.1), off(0.014, 0, 0.012)), add(mid(knee, ankle, 0.72), off(0.006, 0, 0.012)), 0.014 * t, 0.024 * t * muscle, 0.012 * t, 0.35));
  // Calf: two heads, the inner one lower, over a flat sheet that runs into the heel cord.
  s.add(`shin${S}`, 0.013,
    ...belly(add(mid(knee, ankle, 0.02), off(0.016, 0, -0.018)), add(mid(knee, ankle, 0.5), off(0.01, 0, -0.026)), 0.017 * t, 0.0315 * t * muscle, 0.015 * t, 0.5),
    ...belly(add(mid(knee, ankle, 0.02), off(-0.016, 0, -0.018)), add(mid(knee, ankle, 0.56), off(-0.01, 0, -0.026)), 0.017 * t, 0.033 * t * muscle, 0.015 * t, 0.52));
  s.add(`shin${S}`, 0.02, cone(add(mid(knee, ankle, 0.4), off(0, 0, -0.016)), add(mid(knee, ankle, 0.78), off(0, 0, -0.015)), 0.031 * t, 0.018 * t));
  s.add(`shin${S}`, 0.01, cone(add(mid(knee, ankle, 0.66), off(0, 0, -0.026)), p(0, -0.03, -0.031), 0.0105, 0.0095));
  s.add(`foot${S}`, 0.018, ellipsoid(p(0.023, 0.004, 0), [0.011, 0.014, 0.013]), ellipsoid(p(-0.023, 0.01, 0.003), [0.011, 0.014, 0.013]));
};
/** The same for the neck, which joins the body to the head. */
const neckShapes = (s: Solid, { build: b, figure }: Character) => {
  const man = figure === "man";
  s.add("neck", 0.035, cone([0, 1.4, -0.034], [0, 1.545, -0.012], 0.052 * b.neck, 0.0435 * b.neck));
  for (const [m, S] of sides)
    s.add(`clavicle${S}`, 0.045, cone([0.03 * m, man ? 1.458 : 1.448, -0.034], [(0.125 + b.shoulders) * m, 1.418, -0.026], man ? 0.031 : 0.024, man ? 0.038 : 0.032));
  for (const [m] of sides) s.add("neck", 0.024, ...belly([0.053 * m, 1.572, -0.03], [0.013 * m, 1.412, 0.026], 0.011 * b.neck, 0.0105 * b.neck, 0.006, 0.4));
  if (man) s.add("neck", 0.018, ellipsoid([0, 1.487, 0.033], [0.009, 0.013, 0.009]));
};

const feet = (legs: number, muscle: number) => {
  const s = new Solid();
  for (const [m, S] of sides) {
    const f = at(`foot${S}`);
    const p = (x: number, y: number, z: number): Vec3 => [f[0] + x * m, y, f[2] + z];
    ankleShapes(s, m, S, legs, muscle);
    s.add(`foot${S}`, 0.024,
      cone(p(0, 0.075, 0), p(0, 0.05, -0.002), 0.0295, 0.0315),
      ellipsoid(p(0, 0.03, -0.022), [0.031, 0.03, 0.036]),
      cone(p(0, 0.062, 0.02), p(0.006, 0.03, 0.105), 0.03, 0.021),
      cone(p(0.014, 0.022, 0.0), p(0.022, 0.018, 0.095), 0.022, 0.018),
      cone(p(-0.012, 0.034, 0.03), p(-0.018, 0.02, 0.112), 0.019, 0.0205));
    const toes = [[-0.02, 0.15, 0.0145], [0.001, 0.154, 0.0102], [0.015, 0.149, 0.0095], [0.028, 0.14, 0.009], [0.039, 0.128, 0.0088]] as const;
    toes.forEach(([x, z, q], i) =>
      s.add(`toes${S}`, i ? 0.004 : 0.006, cone(p(x * 0.92, 0.021, z - 0.036), p(x, 0.013, z), q * 1.12, q)));
  }
  // Flat soles.
  s.carve(0.006, (_x, y) => y - 0.004);
  return s;
};

const hands = (size: number, arms: number) => {
  const s = new Solid();
  for (const [m, S] of sides) {
    const wrist = at(`hand${S}`);
    const d = normalize(sub(wrist, at(`foreArm${S}`)));
    const palm = (l: number, across: number, z: number): Vec3 => {
      // Across is the thickness of the hand, towards the body.
      const n: Vec3 = [-0.75 * m, -0.66, 0];
      return add(add(add(wrist, scale(d, l)), scale(n, across)), [0, 0, z]);
    };
    s.add(`foreArm${S}`, 0.016, cone(mid(at(`foreArm${S}`), wrist, 0.18), mid(at(`foreArm${S}`), wrist, 1), 0.0365 * arms, 0.0225 * size));
    s.add(`hand${S}`, 0.016, cone(palm(0.004, 0, 0), palm(0.014, 0, 0), 0.0225 * size, 0.0225 * size));
    for (let i = 0; i < 4; i++) {
      const z = 0.028 - i * 0.0185;
      s.add(`hand${S}`, 0.014, cone(palm(0.018, 0.001, z * 0.62), palm(0.074 - Math.abs(i - 1) * 0.004, 0, z), 0.0128 * size, 0.0108 * size));
    }
    s.add(`hand${S}`, 0.014, cone(palm(0.02, 0.009, 0.018), palm(0.05, 0.007, 0.03), 0.0145 * size, 0.0095 * size), ellipsoid(palm(0.045, 0.009, -0.016), [0.016, 0.022, 0.014]));
    (["index", "middle", "ring", "little"] as const).forEach((finger, i) => {
      const a = at(`${finger}1${S}`);
      const b = at(`${finger}2${S}`);
      const q = [0.0092, 0.0095, 0.009, 0.008][i]! * size;
      const tip = add(add(b, scale(d, [0.04, 0.044, 0.041, 0.032][i]!)), [-0.004 * m, -0.003, 0]);
      s.add(`${finger}1${S}`, 0.005, cone(a, b, q * 1.05, q * 0.95));
      s.add(`${finger}2${S}`, 0.004, cone(b, tip, q * 0.96, q * 0.78));
    });
    const a = at(`thumb1${S}`);
    const b = at(`thumb2${S}`);
    s.add(`thumb1${S}`, 0.012, cone(add(a, scale(d, -0.006)), b, 0.014 * size, 0.0108 * size));
    s.add(`thumb2${S}`, 0.004, cone(b, add(b, [0.014 * m, -0.024, 0.008]), 0.0106 * size, 0.0088 * size));
  }
  return s;
};

/** The face opening and hairline: above 0 is under hair. */
export const hairline = (x: number, y: number, z: number, style: Character["hair"]) => {
  x = Math.abs(x);
  if (style === "ponytail" || style === "knot")
    return Math.min((Math.hypot(x / FACE.wide, (y - FACE.middle) / FACE.tall) - 1) * 0.075 + Math.max(0.012 - z, 0) * 3, y - (1.638 - 0.04 * smoothstep(0.02, -0.075, z)));
  const brim = y - 1.687 - 0.004 * smoothstep(0.02, 0.05, x);
  const temple = 0.041 - z - Math.max(1.685 - y, 0) * 0.42;
  return Math.min(Math.max(brim, temple), y - lerp(1.553, 1.6, smoothstep(-0.05, 0, z)));
};

/** An ear: a dish set at an angle, a rolled rim, the fold inside it, the bowl, and the lobe. */
const ear = (s: Solid, m: 1 | -1, size: number) => {
  const back = normalize([0.42 * m, -0.1, -0.9]);
  const up = normalize(sub([0, 1, -0.16], scale(back, dot([0, 1, -0.16], back))));
  const out = scale(cross(back, up), m > 0 ? 1 : 1);
  const face = dot(out, [m, 0, 0]) > 0 ? out : scale(out, -1);
  const root: Vec3 = [0.0715 * m, 1.602, -0.017];
  const at = (b: number, u: number, o = 0): Vec3 => add(add(add(root, scale(back, b * size)), scale(up, u * size)), scale(face, o * size));
  const chain = (blend: number, points: [number, number, number][], radii: number[]) => {
    for (let i = 0; i < points.length - 1; i++) s.add("head", blend, cone(at(...points[i]!), at(...points[i + 1]!), radii[i]! * size, radii[i + 1]! * size));
  };
  const dish = qBasis(back, up, cross(back, up));
  s.add("head", 0.008, ellipsoid(at(0.003, 0.004, 0.001), [0.0155 * size, 0.0245 * size, 0.0032 * size], dish));
  s.add("head", 0.006, ellipsoid(at(-0.001, -0.022, 0.001), [0.0075 * size, 0.0095 * size, 0.0034 * size], dish));
  chain(0.0022, [[-0.007, 0.004, 0.001], [-0.0115, 0.013, 0.002], [-0.007, 0.0245, 0.003], [0.003, 0.0295, 0.0042], [0.0135, 0.0245, 0.0052], [0.018, 0.012, 0.0055], [0.0165, -0.002, 0.005], [0.0115, -0.0135, 0.004], [0.004, -0.024, 0.0025]],
    [0.0016, 0.0024, 0.0027, 0.0028, 0.0027, 0.0025, 0.0022, 0.0022, 0.0032]);
  chain(0.003, [[0.002, 0.018, 0.003], [0.0085, 0.009, 0.0042], [0.0085, -0.003, 0.0042], [0.003, -0.012, 0.0036]], [0.0016, 0.0024, 0.0024, 0.0024]);
  s.carve(0.0025, ellipsoid(at(-0.0005, -0.0015, 0.0055), [0.0066 * size, 0.0095 * size, 0.0062 * size], dish));
  s.carve(0.002, ellipsoid(at(-0.0015, 0.0135, 0.0055), [0.0062 * size, 0.0062 * size, 0.0034 * size], dish));
  s.add("head", 0.003, ellipsoid(at(-0.0098, -0.0035, 0.0036), [0.0034 * size, 0.0052 * size, 0.003 * size], dish));
};

const head = (character: Character) => {
  const s = new Solid();
  neckShapes(s, character);
  sculptFace(s, character);
  for (const [m] of sides) ear(s, m, character.figure === "man" ? 0.97 : 0.88);
  return s;
};

/** Clumps with sharp partings between them. `a` is the angle round the direction the hair flows from. */
const clumps = (a: number, along: number, count: number, seed: number) => {
  const q = a + 0.1 * Math.sin(3 * a + seed) + 0.05 * Math.sin(7 * a + along * 3 + seed * 2);
  return 0.62 * Math.sqrt(Math.abs(Math.sin((q * count) / 2 + seed))) + 0.38 * Math.sqrt(Math.abs(Math.sin(q * count * 1.25 + along * 1.4 + seed * 3)));
};

const hair = ({ hair: style }: Character) => {
  const s = new Solid();
  const C = HAIR.centre;
  const D = style === "ponytail" || style === "knot" ? HAIR.pole.ponytail : HAIR.pole.crop;
  const X = normalize(cross([0, 1, 0], D));
  const U = cross(D, X);
  const groove = (x: number, y: number, z: number, count: number, deep: number, seed: number) => {
    const v: Vec3 = [x - C[0], y - C[1], z - C[2]];
    const l = length(v) || 1;
    const c = dot(v, D) / l;
    const ring = Math.sqrt(Math.max(0, 1 - c * c));
    return (clumps(Math.atan2(dot(v, X), dot(v, U)), c, count, seed) - 0.7) * deep * smoothstep(0.05, 0.55, ring);
  };
  const lock = (joint: string, points: Vec3[], radii: number[], blend: number) => {
    for (let i = 0; i < points.length - 1; i++) s.add(joint, blend, cone(points[i]!, points[i + 1]!, radii[i]!, radii[i + 1]!));
  };

  if (style === "curls") {
    // A rounded crown, shorter at the temples. Broad clumps define the silhouette even without strands.
    s.add("head", 0.018, ellipsoid([0, 1.682, -0.029], [0.092, 0.096, 0.106]));
    s.carve(0.012, (x, y, z) => y - 1.634 - 0.04 * smoothstep(-0.003, 0.06, z) + 0.047 * smoothstep(-0.04, -0.12, z));
    s.offset = (x, y, z) => ripple(x * 46, y * 46, z * 46) * 0.009 + ripple(x * 98, y * 98, z * 98) * 0.003;
    return s;
  }

  if (style === "crop") {
    // Full on top and pushed forwards, clipped short at the sides (the clipped part is painted on the scalp).
    s.add("head", 0.012, ellipsoid([0, 1.665, -0.0165], [0.0725, 0.0785, 0.0905]));
    s.add("head", 0.03, ellipsoid([0, 1.704, 0.004], [0.047, 0.034, 0.043]));
    s.carve(0.012, (x, y, z) => {
      const line = 1.677 + 0.016 * smoothstep(0.02, 0.07, z) - 0.02 * smoothstep(-0.05, -0.09, z);
      return y - line;
    });
    s.offset = (x, y, z) => groove(x, y, z, 17, 0.0022, 1.7);
    return s;
  }

  // Swept back from the hairline into a tail.
  s.add("head", 0.012, ellipsoid([0, 1.6595, -0.0185], [0.0805, 0.0875, 0.0965]));
  s.add("head", 0.03, ellipsoid([0, 1.71, 0.01], [0.056, 0.035, 0.05]));
  s.add("head", 0.03, cone([0, 1.695, -0.082], HAIR.tail[0]!, 0.034, 0.017));
  // Opening for the face, then clear of the ears and the neck.
  s.carve(0.007, (x, y, z) => {
    const oval = (Math.hypot(x / FACE.wide, (y - FACE.middle) / FACE.tall) - 1) * 0.075;
    return Math.max(oval, 0.012 - z);
  });
  s.carve(0.008, (_x, y, z) => y - (1.633 - 0.079 * smoothstep(0.02, -0.075, z)));
  s.offset = (x, y, z) => {
    if (z > -0.112) {
      const rim = Math.hypot(x / FACE.wide, (y - FACE.middle) / FACE.tall) - 1;
      return groove(x, y, z, 26, 0.0018, 0.6) - 0.0044 * (1 - smoothstep(0, 0.35, rim)) * smoothstep(0, 0.02, z) - 0.003 * (1 - smoothstep(0.01, 0.045, hairline(x, y, z, "ponytail"))) * smoothstep(0.02, 0, z);
    }
    const { angle, along } = tailFrame(x, y, z);
    return (clumps(angle, along * 2, 9, 2.1) - 0.7) * 0.004 * smoothstep(0, 0.15, along);
  };
  if (style === "knot") {
    s.add("head", 0.006, ellipsoid(HAIR.knot, [0.043, 0.043, 0.043]));
    return s;
  }
  const T = HAIR.tail;
  s.add("tail1", 0.004, ellipsoid(add(T[0]!, [0, -0.002, -0.008]), [0.0185, 0.0185, 0.0125], qAxis([1, 0, 0], 0.5)));
  lock("tail1", [add(T[0]!, [0, -0.003, -0.014]), mid(T[0]!, T[1]!, 0.55), T[1]!], [0.0115, 0.0165, 0.0185], 0.006);
  lock("tail2", [T[1]!, mid(T[1]!, T[2]!, 0.5), T[2]!], [0.0185, 0.019, 0.016], 0.01);
  lock("tail3", [T[2]!, mid(T[2]!, T[3]!, 0.6)], [0.016, 0.004], 0.009);
  return s;
};

/** Angle round the ponytail, and distance along it in links. */
const tailFrame = (x: number, y: number, z: number) => {
  let best = { d: Infinity, angle: 0, along: 0 };
  for (let i = 0; i < 3; i++) {
    const a = HAIR.tail[i]!;
    const b = HAIR.tail[i + 1]!;
    const ab = sub(b, a);
    const t = clamp(((y - a[1]) * ab[1] + (z - a[2]) * ab[2]) / (ab[1] ** 2 + ab[2] ** 2), 0, 1);
    const p: Vec3 = [x, y - a[1] - ab[1] * t, z - a[2] - ab[2] * t];
    const d = length(p);
    if (d < best.d) {
      const l = Math.hypot(ab[1], ab[2]);
      best = { d, angle: Math.atan2(p[0], (p[1] * -ab[2] + p[2] * ab[1]) / l), along: i + t };
    }
  }
  return best;
};

/** Which joints share a vertex: each one's weight falls with distance from its own shapes. */
const skin = (solid: Solid, raw: RawMesh, spread: number, passes: number) => {
  const count = raw.positions.length / 3;
  const J = JOINTS.length;
  let w = new Float32Array(count * J);
  const owned = solid.shapes.filter((s) => s.joint).map((s) => ({ ...s, index: jointIndex(s.joint!) }));
  const near = (a: number, b: number) => a === b || PARENT[a] === b || PARENT[b] === a || (PARENT[a] === PARENT[b] && PARENT[a]! >= 0);
  // Fingers must stay apart; wrists and ankles bend over a longer stretch.
  const soft = JOINTS.map((name) => (/^(foreArm|hand)/.test(name) ? Math.max(spread, 0.012) : /^(upperArm|clavicle)/.test(name) ? spread * 1.5 : spread));
  const best = new Float32Array(J);
  for (let v = 0; v < count; v++) {
    const [x, y, z] = [raw.positions[v * 3]!, raw.positions[v * 3 + 1]!, raw.positions[v * 3 + 2]!];
    best.fill(1);
    let main = 0;
    for (const s of owned) {
      const d = s.distance(x, y, z);
      if (d < best[s.index]!) best[s.index] = d;
      if (best[s.index]! < best[main]!) main = s.index;
    }
    for (let j = 0; j < J; j++)
      if (best[j]! < 1 && near(j, main)) w[v * J + j] = Math.exp(-(best[j]! - best[main]!) / soft[j]!);
  }
  const links: Set<number>[] = Array.from({ length: count }, () => new Set());
  for (let i = 0; i < raw.indices.length; i += 3) {
    const [a, b, c] = [raw.indices[i]!, raw.indices[i + 1]!, raw.indices[i + 2]!];
    links[a]!.add(b).add(c);
    links[b]!.add(a).add(c);
    links[c]!.add(a).add(b);
  }
  const normalise = () => {
    for (let v = 0; v < count; v++) {
      let sum = 0;
      for (let j = 0; j < J; j++) sum += w[v * J + j]!;
      for (let j = 0; j < J; j++) w[v * J + j]! /= sum || 1;
    }
  };
  normalise();
  for (let p = 0; p < passes; p++) {
    const next = new Float32Array(w.length);
    for (let v = 0; v < count; v++) {
      const l = links[v]!;
      for (let j = 0; j < J; j++) {
        let sum = 0;
        for (const o of l) sum += w[o * J + j]!;
        next[v * J + j] = l.size ? w[v * J + j]! * 0.4 + (sum / l.size) * 0.6 : w[v * J + j]!;
      }
    }
    w = next;
  }
  // The top of the shoulder stays with the collar bone when the arm lifts, and the waist stays with the hips.
  for (const [, S] of sides) {
    const [arm, clavicle, thigh, hips] = [`upperArm${S}`, `clavicle${S}`, `thigh${S}`, "hips"].map(jointIndex) as [number, number, number, number];
    const root = at(`upperArm${S}`);
    const down = normalize(sub(at(`foreArm${S}`), root));
    for (let v = 0; v < count; v++) {
      const p: Vec3 = [raw.positions[v * 3]!, raw.positions[v * 3 + 1]!, raw.positions[v * 3 + 2]!];
      const give = (from: number, to: number, keep: number) => {
        const moved = w[v * J + from]! * (1 - keep);
        w[v * J + from]! -= moved;
        w[v * J + to]! += moved;
      };
      if (w[v * J + arm]!) give(arm, clavicle, lerp(0.3, 1, smoothstep(-0.03, 0.115, dot(sub(p, root), down))));
      if (w[v * J + thigh]!) give(thigh, hips, 1 - 0.75 * smoothstep(0.9, 0.975, p[1]));
    }
  }
  const joints = new Uint8Array(count * 4);
  const weights = new Uint8Array(count * 4);
  for (let v = 0; v < count; v++) {
    const row = Array.from(w.subarray(v * J, v * J + J), (value, j) => ({ value, j })).sort((a, b) => b.value - a.value).slice(0, 4);
    const sum = row.reduce((s, r) => s + r.value, 0) || 1;
    let left = 255;
    row.forEach((r, i) => {
      const q = i === 3 ? 0 : Math.min(left, Math.round((r.value / sum) * 255));
      joints[v * 4 + i] = r.j;
      weights[v * 4 + i] = q;
      left -= q;
    });
    weights[v * 4]! += left;
  }
  return { joints, weights };
};

export const sculpt = async (character: Character, detail = 1): Promise<RiderMesh> => {
  const { build } = character;
  bind = skeletonFor({ ...build, height: 1 }).bind;
  type Part = {
    solid: Solid; min: Vec3; max: Vec3; cell: number; part: number; spread: number; passes: number;
    /** How far the light mesh may stray from the sculpt, metres. */
    error: number;
    keep?: (p: Vec3) => boolean;
  };
  const parts: Part[] = [];
  const wrist = at("handL");
  const wide = build.shoulders;
  parts.push({ solid: torsoAndLimbs(character), min: [-0.58 - wide, 0.06, -0.21], max: [0.58 + wide, 1.54, 0.2], cell: 0.0072, part: PART.body, spread: 0.022, passes: 16, error: 0.0006,
    keep: (p) => p[1] > 0.157 && Math.abs(p[0]) < wrist[0] - 0.034 && p[1] < 1.508 });
  parts.push({ solid: feet(build.legs, build.muscle), min: [-0.2, -0.01, -0.09], max: [0.2, 0.19, 0.16], cell: 0.0046, part: PART.foot, spread: 0.012, passes: 9, error: 0.0006, keep: (p) => p[1] < 0.166 });
  const h = hands(build.hands, build.arms);
  for (const [m] of sides) {
    const a: Vec3 = [m > 0 ? 0.415 + wide : -0.68 - wide, 0.76, -0.09];
    parts.push({ solid: h, min: a, max: [a[0] + 0.265, 1.12, 0.13], cell: 0.0036, part: PART.hand, spread: 0.0035, passes: 5, error: 0.0004, keep: (p) => Math.abs(p[0]) > wrist[0] - 0.041 });
  }
  const skull = head(character);
  const cap = hair(character);
  parts.push({ solid: skull, min: [-0.108, 1.44, -0.12], max: [0.108, 1.75, 0.125], cell: 0.00125, part: PART.head, spread: 0.02, passes: 14, error: 0.00012, keep: (p) => p[1] > (p[2] > 0.05 ? 1.49 : 1.505) });
  parts.push({ solid: cap, min: [-0.11, 1.38, -0.31], max: [0.11, 1.79, 0.11], cell: 0.003, part: PART.hair, spread: 0.012, passes: 6, error: 0.0006 });

  const positions: number[] = [];
  const normals: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const paint: number[] = [];
  const indices: number[] = [];
  const everything = parts.map((p) => p.solid);
  const distance = (x: number, y: number, z: number) => Math.min(...everything.map((s) => s.distance(x, y, z)));

  for (const part of parts) {
    const raw = mesh(part.solid, part.min, part.max, part.cell / detail);
    const { keep } = part;
    if (keep) {
      const kept: number[] = [];
      const inside = (v: number) => keep([raw.positions[v * 3]!, raw.positions[v * 3 + 1]!, raw.positions[v * 3 + 2]!]);
      for (let i = 0; i < raw.indices.length; i += 3) {
        const t = raw.indices.slice(i, i + 3);
        if (t.some(inside)) kept.push(...t);
      }
      raw.indices = kept;
    }
    const bound = skin(part.solid, raw, part.spread, Math.round(part.passes * detail));
    const light = await simplify(raw, part.error);
    const base = positions.length / 3;
    const place = new Map<number, number>();
    for (const v of light.used) {
      place.set(v, base + place.size);
      const p = raw.positions.slice(v * 3, v * 3 + 3) as Vec3;
      const n = raw.normals.slice(v * 3, v * 3 + 3) as Vec3;
      positions.push(...p);
      normals.push(...n);
      joints.push(...bound.joints.subarray(v * 4, v * 4 + 4));
      weights.push(...bound.weights.subarray(v * 4, v * 4 + 4));
      let shade = 0;
      for (const s of [0.008, 0.018, 0.036, 0.07]) {
        const q = distance(p[0] + n[0] * s, p[1] + n[1] * s, p[2] + n[2] * s);
        shade += clamp(1 - q / s, 0, 1) * 0.25;
      }
      paint.push(part.part, Math.round(255 * clamp(1 - shade * 0.95, 0, 1)), 0, 0);
    }
    for (const v of light.indices) indices.push(place.get(v)!);
  }
  // Eyeballs.
  for (const [m] of sides) {
    const base = positions.length / 3;
    const rings = 14;
    const spokes = 20;
    for (let i = 0; i <= rings; i++)
      for (let j = 0; j <= spokes; j++) {
        const a = (i / rings) * Math.PI * 0.62;
        const b = (j / spokes) * Math.PI * 2;
        const n: Vec3 = [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)];
        positions.push(EYE[0] * m + n[0] * EYE_RADIUS, EYE[1] + n[1] * EYE_RADIUS, EYE[2] + n[2] * EYE_RADIUS);
        normals.push(...n);
        joints.push(jointIndex("head"), 0, 0, 0);
        weights.push(255, 0, 0, 0);
        paint.push(PART.eye, 225, 0, 0);
        if (i < rings && j < spokes) {
          const q = base + i * (spokes + 1) + j;
          indices.push(q, q + spokes + 1, q + 1, q + 1, q + spokes + 1, q + spokes + 2);
        }
      }
  }
  return {
    positions: new Float32Array(positions.map((v) => v * build.height)), normals: new Float32Array(normals), joints: new Uint8Array(joints),
    weights: new Uint8Array(weights), paint: new Uint8Array(paint), indices: new Uint32Array(indices),
    strands: comb(character, skull, cap),
  };
};
