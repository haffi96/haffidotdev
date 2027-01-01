import { add, lerp, mix3, smoothstep, sub, type Vec3 } from "@haffi/engine/math";
import type { View } from "@haffi/engine/renderer";
import type { Ocean } from "./ocean.ts";

/** Seconds from commitment. The face builds while the rider pushes up.
 * Steering returns as the feet land, before the camera finishes following. */
export const PLANT = 0.26;
export const FACE = 0.81;
export const STAND = 0.96;
export const STEER = 0.75;
export const FOLLOW = 1.65;

/** Interpolate in a board-centred arc. Cutting straight across the chord
 * swept by the camera zooms into the rider halfway through the turn. */
export const catchView = (ocean: Ocean, position: Vec3, ride: View, aspect: number, elapsed: number, reduced: boolean): View => {
  const start = ocean.view(position, aspect);
  const t = smoothstep(0, FOLLOW, elapsed);
  const a = sub(start.eye, position);
  const b = sub(ride.eye, position);
  const yaw = Math.atan2(b[0], b[2]) * t;
  const radius = lerp(a[2], Math.hypot(b[0], b[2]), t);
  const eye = add(position, [Math.sin(yaw) * radius, lerp(a[1], b[1], t), Math.cos(yaw) * radius]);
  // Transfer the look-ahead through centre so the surfer stays framed on narrow screens.
  const lead = mix3(start.target, ride.target, t);
  const centre = add(position, [0, 0.65, 0]);
  const target = mix3(lead, centre, (reduced ? 1 : 0.88) * 4 * t * (1 - t));
  return { eye, target, fov: lerp(start.fov, ride.fov, t), up: mix3([0, 1, 0], ride.up ?? [0, 1, 0], t) };
};
