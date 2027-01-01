/** A board spinning under a rider. Local +Z points to the nose, +Y through the deck. */
import { mad, qAxis, qMul, qRotate, smoothstep, type Quat, type Vec3 } from "../math.ts";

export const FLIP_SECONDS = 0.56;
/** Shared by the board transform, the rider's feet and the catch timer. */
export const boardReleases = {
  kick: { seconds: FLIP_SECONDS, scoop: 0, roll: 1 },
  heel: { seconds: 0.6, scoop: 0, roll: -1 },
  double: { seconds: 0.84, scoop: 0, roll: 2 },
  shove: { seconds: 20 / 30, scoop: 1, roll: 0 },
  tre: { seconds: 21 / 30, scoop: -1, roll: 1 },
} as const;
export type BoardRelease = keyof typeof boardReleases;

/** Roll around the centre of the board, not its top surface. Keep feet clear of both rails.
 * A brief push off the deck and a catch bracket the near-constant spin in free flight. */
export const boardRelease = (position: Vec3, rotation: Quat, up: Vec3, thickness: number, phase: number, kind: BoardRelease) => {
  const lift = smoothstep(0, 0.27, phase) * smoothstep(1, 0.73, phase);
  // Delay a double until both feet have cleared the first rising rail.
  const margin = kind === "double" ? 0.14 : 0.09;
  const t = Math.max(0, Math.min(1, (phase - margin) / (1 - 2 * margin)));
  const angle = 2 * Math.PI * (t + 0.45 * (smoothstep(0, 1, t) - t));
  // A scoop turns the board flat about its original deck normal. A tre adds
  // one roll about the moving nose. Neither turn counts towards a body spin.
  const { scoop, roll } = boardReleases[kind];
  const yaw = qMul(rotation, qAxis([0, 1, 0], angle * scoop));
  const spin = roll ? qMul(yaw, qAxis([0, 0, 1], angle * roll)) : yaw;
  const centre = mad(position, up, -(roll ? 0.16 : 0.11) * lift - thickness * 0.5);
  const drift = mad(centre, qRotate(rotation, [1, 0, 0]), -scoop * 0.085 * Math.sin(Math.PI * t));
  return {
    feet: mad(position, up, 0.23 * lift),
    crouch: 0.65 * lift,
    board: {
      position: mad(drift, qRotate(spin, [0, 1, 0]), thickness * 0.5),
      rotation: spin,
    },
  };
};

export const kickflip = (position: Vec3, rotation: Quat, up: Vec3, thickness: number, phase: number) =>
  boardRelease(position, rotation, up, thickness, phase, "kick");
