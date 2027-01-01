import { Breaker } from "@haffi/engine/surface/breaker";
import { normalize, type Vec3 } from "@haffi/engine/math";
import type { Look, View } from "@haffi/engine/renderer";

const sun = normalize([1, 0.145, 0.055]);

/** The last hour of light, sun low down the line, framed by the opening of the barrel. */
export const emeraldBay: Look = {
  sun,
  zenith: [0.027, 0.095, 0.17],
  horizon: [0.22, 0.33, 0.39],
  dusk: [0.94, 0.43, 0.19],
  glow: [1.72, 0.79, 0.29],
  sunColor: [11, 6.3, 3.1],
  ambient: [0.25, 0.39, 0.48],
  cloudCover: 0.83,
  land: [0.05, 0.075, 0.04],
  seed: 3.4,
  haze: 0.0006,
  exposure: 0.92,
  contrast: 1.05,
  saturation: 1.12,
  warmth: 0.02,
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
    sun: normalize([0.66, 0.66, -0.36]),
    zenith: [0.024, 0.18, 0.45], horizon: [0.42, 0.63, 0.76], dusk: [0.6, 0.85, 0.92],
    glow: [1.9, 1.8, 1.6], sunColor: [8.2, 7.7, 6.5], ambient: [0.36, 0.52, 0.63],
    cloudCover: 0.57, land: [0.16, 0.14, 0.09], seed: 9.1, haze: 0.00042, exposure: 1.02, contrast: 1.04, saturation: 1.1,
  },
  outer: {
    sun: normalize([0.77, 0.33, 0.46]),
    zenith: [0.1, 0.135, 0.16], horizon: [0.36, 0.42, 0.44], dusk: [0.62, 0.6, 0.53],
    glow: [0.9, 0.84, 0.7], sunColor: [5.6, 5.3, 4.8], ambient: [0.34, 0.42, 0.45],
    cloudCover: 1.32, land: [0.03, 0.04, 0.045], seed: 17.7, haze: 0.00085, exposure: 1.0, contrast: 1.1, saturation: 0.9, warmth: -0.01, murk: 0.6, glint: 0.14,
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
