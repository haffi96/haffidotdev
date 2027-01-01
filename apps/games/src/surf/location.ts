import { Breaker } from "@haffi/engine/surface/breaker";
import { normalize, type Vec3 } from "@haffi/engine/math";
import type { Look, View } from "@haffi/engine/renderer";

const sun = normalize([1, 0.145, 0.055]);

/** The last hour of light, sun low down the line, framed by the opening of the barrel. */
export const emeraldBay: Look = {
  sun, grade: [1.12, .99, .88, 1.36],
  zenith: [0.027, 0.095, 0.17],
  horizon: [0.22, 0.33, 0.39],
  dusk: [0.94, 0.43, 0.19],
  glow: [1.72, 0.79, 0.29],
  sunColor: [11, 6.3, 3.1],
  ambient: [0.25, 0.39, 0.48],
  cloudCover: 0.83,
  headlands: true,
  palms: true,
  seed: 3.4,
  haze: 0.0006,
  exposure: 0.84,
};

export const BREAKS = ["bay", "point", "outer"] as const;
export type BreakName = (typeof BREAKS)[number];

/** Each break has its own peel speed, curl width, distance to closure and light. */
export const BREAK_INFO = {
  bay: { name: "Emerald Bay", height: 6, description: "Long sunset barrels", celerity: 11, throwDistance: 1.05, peel: 9, phaseLength: 9 },
  point: { name: "Glass Point", height: 7.5, description: "Fast, tight walls", celerity: 11.7, throwDistance: 0.93, peel: 10.8, phaseLength: 11 },
  outer: { name: "Outer Reef", height: 9.5, description: "Wide, heavy peaks", celerity: 12.8, throwDistance: 1.26, peel: 10.3, phaseLength: 13.5 },
} as const;

const looks: Record<BreakName, Look> = {
  bay: emeraldBay,
  point: {
    grade: [1, 1.02, 1.03, 1.32], sun: normalize([0.63, 0.81, 0.56]),
    zenith: [0.024, 0.18, 0.45], horizon: [0.42, 0.63, 0.76], dusk: [0.6, 0.85, 0.92],
    glow: [1.9, 1.8, 1.6], sunColor: [8.2, 7.7, 6.5], ambient: [0.36, 0.52, 0.63],
    cloudCover: 0.57, headlands: true, seed: 9.1, haze: 0.00042, exposure: 0.78,
  },
  outer: {
    grade: [.86, .98, 1.16, 1.16], sun: normalize([0.77, 0.33, 0.46]),
    zenith: [0.024, 0.064, 0.155], horizon: [0.20, 0.32, 0.46], dusk: [0.66, 0.48, 0.49],
    glow: [1.1, 0.64, 0.54], sunColor: [7.8, 6.7, 6.3], ambient: [0.28, 0.41, 0.57],
    cloudCover: 0.91, headlands: false, seed: 17.7, haze: 0.001, exposure: 0.91,
  },
};

export const lookFor = (name: BreakName) => looks[name];
export const waveFor = (name: BreakName) => {
  const { height, celerity, throwDistance, peel, phaseLength } = BREAK_INFO[name];
  const { sun } = lookFor(name);
  return new Breaker({ height, celerity, throwDistance, peel, phaseLength, sun: [sun[2], sun[1]] });
};
export const emeraldWave = () => waveFor("bay");

export const VIEWS = ["chase", "front", "barrel", "behind", "line", "above"] as const;
export type ViewName = (typeof VIEWS)[number];

/** Fixed cameras, placed relative to where the lip starts to throw. */
export const fixedView = (name: ViewName, front: number): View => {
  const at = (x: number, y: number, z: number): Vec3 => [front + x, y, z];
  switch (name) {
    case "front": return { eye: at(16, 2.4, 25), target: at(-7, 3.2, 0), fov: 0.75 };
    case "barrel": return { eye: at(-15.5, 1.75, 2.3), target: at(4, 2.1, 2.9), fov: 1.25 };
    case "behind": return { eye: at(-4, 9, -26), target: at(-3, 3.5, 4), fov: 0.85 };
    case "line": return { eye: at(24, 2.2, 6.5), target: at(-8, 2.9, 1.4), fov: 0.6 };
    case "above": return { eye: at(8, 34, 40), target: at(-8, 0, 0), fov: 0.8 };
    default: return { eye: at(-6, 2.6, 9.5), target: at(9, 3.2, -1.5), fov: 0.95 };
  }
};
