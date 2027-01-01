/** Places on a rider that the sculpt, the strands and the shader must agree on. Bind pose, shared skeleton, metres. */
import { normalize, type Vec3 } from "../math.ts";

export const PART = { body: 0, head: 1, hair: 2, eye: 3, hand: 4, foot: 5, board: 6 } as const;

/** Where the clothes end. */
export const OUTFIT = {
  springsuit: { hem: 0.735, sleeve: 0.135, waist: 0, collar: 0.076 },
  boardshorts: { hem: 0.587, sleeve: 0.165, waist: 0.962, collar: 0.086 },
} as const;

/** Middle of the left eyeball, and its radius. */
export const EYE: Vec3 = [0.0315, 1.617, 0.0642];
export const EYE_RADIUS = 0.0162;
/** Eye opening: half its width, how far it opens above and below the middle, how much the outer corner rises, and the fold above. */
export const LID = { half: 0.0154, top: 0.0053, low: 0.0048, tilt: 0.075, fold: 0.0043 };
/** Height of the edge of the upper and lower lid, `x` outwards from the pupil. Highest towards the nose, lowest away from it. */
export const lids = (x: number) => {
  const q = Math.max(-1, Math.min(1, x / LID.half));
  const u = Math.abs(q);
  return { u, top: LID.top * Math.sqrt(1 - u ** 2.2) * (1 - 0.1 * q) + x * LID.tilt, low: -LID.low * Math.sqrt(1 - u ** 2.2) * (1 + 0.16 * q) + x * LID.tilt };
};
/** Mouth: height of the parting line, half its width, height of each lip, and how far the corners rise. */
export const MOUTH = { y: 1.5508, half: 0.0235, up: 0.0076, low: 0.0088, smile: 0.0021 };
/** Heights of the parting line and of the outer edge of each lip, `x` from the middle. */
export const lips = (x: number, full: number) => {
  const m = Math.min(1, Math.abs(x) / MOUTH.half);
  const part = MOUTH.y + MOUTH.smile * m * m - 0.0007 * Math.exp(-((m / 0.22) ** 2));
  return {
    part,
    top: part + MOUTH.up * full * (1 - m) * (1 + 1.12 * m) * (1 - 0.16 * Math.exp(-((m / 0.13) ** 2))),
    low: part - MOUTH.low * full * (1 - m ** 2.2) ** 1.1 * (1 - 0.1 * m),
  };
};
const g = (v: number) => v.toFixed(6);
/** `lids` and `lips` for the shader. Both return the parting or middle too: lidEdges gives (top, low, u), lipEdges (part, top, low, m). */
export const edgesWgsl = `
fn lidEdges(x: f32) -> vec3f {
  let q = clamp(x / ${g(LID.half)}, -1.0, 1.0); let u = abs(q); let open = sqrt(1.0 - pow(u, 2.2));
  return vec3f(${g(LID.top)} * open * (1.0 - 0.1 * q) + x * ${g(LID.tilt)}, -${g(LID.low)} * open * (1.0 + 0.16 * q) + x * ${g(LID.tilt)}, u);
}
fn lipEdges(x: f32, full: f32) -> vec4f {
  let raw = abs(x) / ${g(MOUTH.half)}; let m = min(raw, 1.0);
  let part = ${g(MOUTH.y)} + ${g(MOUTH.smile)} * m * m - 0.0007 * exp(-pow(m / 0.22, 2.0));
  return vec4f(part, part + ${g(MOUTH.up)} * full * (1.0 - m) * (1.0 + 1.12 * m) * (1.0 - 0.16 * exp(-pow(m / 0.13, 2.0))),
    part - ${g(MOUTH.low)} * full * pow(1.0 - pow(m, 2.2), 1.1) * (1.0 - 0.1 * m), raw);
}`;

/** Middle of the head, the point hair flows from, and the ponytail's path. */
export const HAIR = {
  centre: [0, 1.655, -0.012] as Vec3,
  pole: { ponytail: normalize([0, 0.035, -0.096]), crop: normalize([0.018, 0.09, -0.042]) },
  knot: [0, 1.729, -0.115] as Vec3,
  tail: [[0, 1.69, -0.105], [0, 1.655, -0.185], [0, 1.575, -0.235], [0, 1.43, -0.262]] as Vec3[],
};
/** Edge of the opening for the face in long hair: half width, height, middle. */
export const FACE = { wide: 0.0685, tall: 0.1005, middle: 1.593 };
/** Brows: start and length along the face, height, and thickness at each end. */
export const BROW = { start: 0.0135, length: 0.0385, height: 1.6385, inner: 0.0033, outer: 0.0009 };
