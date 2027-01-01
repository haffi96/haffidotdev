import { qAxis, qMul } from "@haffi/engine/math";
import type { SnowFrame } from "./physics.ts";

/** Standing at the top with the board across the hill and the valley behind, for the menu. */
export const posing = (s: SnowFrame, time: number): SnowFrame =>
  ({ ...s, rotation: qMul(s.rotation, qAxis([0, 1, 0], Math.PI - 0.35 * s.side)), elapsed: time, velocity: [0, 0, 0], speed: 0, edge: 0, brake: 1, tuck: 0, charge: 0 });
