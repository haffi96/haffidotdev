/** The cast: everything that makes one rider different from another. Same skeleton, same movements. */
import type { Vec3 } from "../math.ts";

export type Character = {
  id: string;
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
  hair: "ponytail" | "crop";
  /** Springsuit, or vest and boardshorts. */
  outfit: "springsuit" | "boardshorts";
  /** Linear colours. */
  colors: { skin: Vec3; hair: Vec3; hairTips: Vec3; iris: Vec3; main: Vec3; second: Vec3; trim: Vec3; board: Vec3 };
};

export const CAST = {
  woman: {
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
} satisfies Record<string, Character>;

export type RiderId = keyof typeof CAST;
