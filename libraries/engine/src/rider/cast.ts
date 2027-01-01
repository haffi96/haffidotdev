/** The cast: everything that makes one rider different from another. Same skeleton, same movements. */
import type { Vec3 } from "../math.ts";

// Keep the two original ids so saved riders and their downloaded meshes survive an update.
export const RIDER_IDS = ["woman", "man", "kai", "ines"] as const;
export type RiderId = typeof RIDER_IDS[number];

/** Pose adjustments, applied before IK. They never change the score or the board physics. */
export type RidingStyle = { compression: number; turn: number; reach: number };

export type Character = {
  id: RiderId;
  name: string;
  style: RidingStyle;
  build: {
    /** Overall size against the shared skeleton. */
    height: number;
    /** How much further out each shoulder sits, metres. */
    shoulders: number;
    chest: number; waist: number; hips: number; arms: number; legs: number; neck: number; hands: number; muscle: number;
  };
  figure: "woman" | "man";
  face: {
    /** Half the width of the jaw at its corners, and of the chin, metres. */
    jaw: number; chin: number; cheek: number; brow: number;
    /** Thickness of the nose, and width across its wings. */
    nose: number; wings: number; lips: number; browHair: number; stubble: number; lashes: number; freckles: number;
  };
  hair: "ponytail" | "crop" | "knot" | "curls";
  /** Springsuit, or vest and boardshorts. */
  outfit: "springsuit" | "boardshorts";
  /** Linear colours. */
  colors: { skin: Vec3; hair: Vec3; hairTips: Vec3; iris: Vec3; main: Vec3; second: Vec3; trim: Vec3; board: Vec3 };
};

export const CAST = {
  woman: {
    name: "Mara", style: { compression: 0, turn: 1, reach: 1.08 },
    id: "woman", figure: "woman", hair: "ponytail", outfit: "springsuit",
    build: { height: 1, shoulders: 0, chest: 1, waist: 1, hips: 1, arms: 1, legs: 1, neck: 0.92, hands: 0.96, muscle: 1 },
    face: {
      jaw: 0.0495, chin: 0.0255, cheek: 1.1, brow: 0.45, nose: 0.8, wings: 0.9, lips: 1.14,
      browHair: 0.72, stubble: 0, lashes: 1, freckles: 1,
    },
    colors: {
      skin: [0.46, 0.28, 0.205], hair: [0.15, 0.08, 0.04], hairTips: [0.6, 0.37, 0.2], iris: [0.062, 0.088, 0.062],
      main: [0.74, 0.1, 0.038], second: [0.012, 0.028, 0.062], trim: [0.86, 0.74, 0.55], board: [0.76, 0.71, 0.6],
    },
  },
  man: {
    name: "Sol", style: { compression: 0.15, turn: 1.13, reach: 0.96 },
    id: "man", figure: "man", hair: "crop", outfit: "boardshorts",
    build: { height: 1.05, shoulders: 0.024, chest: 1.13, waist: 1.14, hips: 0.97, arms: 1.2, legs: 1.06, neck: 1.2, hands: 1.1, muscle: 1.12 },
    face: {
      jaw: 0.0575, chin: 0.0325, cheek: 0.7, brow: 1.25, nose: 1.04, wings: 1.12, lips: 0.94,
      browHair: 1.2, stubble: 1, lashes: 0.35, freckles: 0,
    },
    colors: {
      skin: [0.235, 0.131, 0.086], hair: [0.016, 0.011, 0.009], hairTips: [0.034, 0.02, 0.012], iris: [0.075, 0.034, 0.013],
      main: [0.66, 0.285, 0.022], second: [0.012, 0.04, 0.055], trim: [0.86, 0.78, 0.62], board: [0.66, 0.72, 0.7],
    },
  },
  kai: {
    id: "kai", name: "Kai", figure: "man", hair: "knot", outfit: "boardshorts",
    style: { compression: -0.08, turn: 0.83, reach: 0.88 },
    build: { height: 1.09, shoulders: 0.01, chest: 1.03, waist: 1.02, hips: 0.94, arms: 1, legs: 0.94, neck: 1.04, hands: 1, muscle: 0.89 },
    face: {
      jaw: 0.051, chin: 0.027, cheek: 1.18, brow: 0.75, nose: 0.95, wings: 0.97, lips: 1.04,
      browHair: 1.08, stubble: 0.16, lashes: 0.59, freckles: 0.4,
    },
    colors: {
      skin: [0.37, 0.21, 0.135], hair: [0.045, 0.026, 0.016], hairTips: [0.3, 0.144, 0.045], iris: [0.042, 0.071, 0.112],
      main: [0.033, 0.51, 0.46], second: [0.028, 0.046, 0.15], trim: [0.97, 0.81, 0.45], board: [0.78, 0.86, 0.78],
    },
  },
  ines: {
    id: "ines", name: "Inés", figure: "woman", hair: "curls", outfit: "springsuit",
    style: { compression: 0.09, turn: 1.2, reach: 1.12 },
    build: { height: 0.953, shoulders: 0.009, chest: 1.05, waist: 1.07, hips: 1.085, arms: 1.12, legs: 1.15, neck: 1.02, hands: 1.04, muscle: 1.17 },
    face: {
      jaw: 0.0525, chin: 0.03, cheek: 0.95, brow: 0.56, nose: 0.91, wings: 1.14, lips: 1.24,
      browHair: 1.05, stubble: 0, lashes: 1.1, freckles: 0.14,
    },
    colors: {
      skin: [0.147, 0.069, 0.043], hair: [0.013, 0.007, 0.006], hairTips: [0.09, 0.037, 0.023], iris: [0.048, 0.019, 0.008],
      main: [0.54, 0.135, 0.57], second: [0.058, 0.01, 0.088], trim: [0.93, 0.66, 0.1], board: [0.9, 0.645, 0.34],
    },
  },
} satisfies Record<RiderId, Character>;
