import { smoothstep, type Vec3 } from "@haffi/engine/math";
import { noise2 } from "@haffi/engine/noise";
import { riverCurrent } from "@haffi/engine/surface/river";

export const LENGTH = 480;
export const FALL = 0.023;
export const center = (z: number) => smoothstep(12, 60, z) * (9 * Math.sin(z * 0.028) + 2.6 * Math.sin(z * 0.064));
export const halfWidth = (z: number) => 8.2 + 1.3 * Math.sin(z * 0.052) + 0.8 * Math.cos(z * 0.089);
export const drops = [
  { z: 103, height: 2, length: 5.5 },
  { z: 222, height: 3, length: 6 },
  { z: 352, height: 4.4, length: 6.5 },
];

export function rapid(z: number) {
  let energy = 0;
  for (const drop of drops) {
    const d = z - drop.z;
    energy += smoothstep(-28, 2, d) * smoothstep(51, 15, d);
  }
  return energy;
}

/** The river's fall without its waves. The banks follow this. */
export function level(z: number) {
  let h = -FALL * z;
  for (const drop of drops) h -= drop.height * smoothstep(0, 1, (z - drop.z) / drop.length);
  return h;
}

/** Base surface including the stationary wave train at the foot of each drop. */
export function bedHeight(x: number, z: number) {
  let h = level(z);
  for (const drop of drops) {
    const d = (z - drop.z) / drop.length;
    if (d > 1 && d < 3.6) h += 0.15 * drop.height * Math.sin((d - 1) * Math.PI * 2.6) * ((3.6 - d) / 2.6) ** 1.4;
  }
  return h + 0.1 * rapid(z) * Math.sin(z * 0.94 + x * 0.75);
}

/** Travelling waves: along x and z per metre, speed, and height in still and in broken water. Shared with the shader. */
export const trains = [
  [1.3, 1.7, 5.2, 0.028, 0.1], [-1.8, 2.5, 6.3, 0.016, 0.058], [0.55, 0.9, 3.1, 0.022, 0.07],
] as const;

export function height(x: number, z: number, time = 0) {
  const energy = rapid(z);
  let h = bedHeight(x, z);
  for (const [kx, kz, speed, calm, rough] of trains) h += (calm + rough * energy) * Math.sin(x * kx + z * kz - speed * time);
  return h;
}

/** Water depth. Only drawn: the hull never touches the bottom. */
export function depth(x: number, z: number) {
  const across = Math.min(1, Math.abs(x - center(z)) / (halfWidth(z) + 0.3));
  let pool = 1.5 + 0.5 * noise2(z * 0.05, 3);
  for (const drop of drops) {
    const d = z - drop.z;
    pool += 1.4 * smoothstep(drop.length * 0.8, drop.length * 1.6, d) * smoothstep(32, 14, d) - 1.0 * smoothstep(-12, 0, d) * smoothstep(5, 2, d);
  }
  const bars = 1 + 0.34 * noise2(x * 0.3, z * 0.16);
  return Math.max(0, pool * bars * (1 - across ** 2.6));
}

// Course positions are offsets from the middle of the channel, +X on river left.
export const gates = ([
  [27, 0, 3.1], [61, 2.6, 2.8], [91, -2.7, 2.6], [134, -2.9, 2.6],
  [174, 2.8, 2.5], [209, -2.7, 2.5], [253, 2.7, 2.5], [286, -2.6, 2.4],
  [320, 2.8, 2.4], [344, 0, 2.6], [389, -2.6, 2.5], [423, 2.7, 2.4], [458, -2.6, 2.4],
] as const).map(([z, offset, halfWidth]) => ({ x: center(z) + offset, z, halfWidth }));

export const rocks = ([
  [44, -4.3, 1.4], [72, 4.3, 1.5], [81, -4.9, 1.1], [98, 4.2, 1.3],
  [121, -5.3, 1.5], [127, 3.6, 1.4], [154, -1.7, 1.4], [159, 5.2, 1.2],
  [186, 4.7, 1.6], [197, 1.6, 1.1], [216, 4.4, 1.7], [239, -2.9, 1.5],
  [265, 4.4, 1.3], [276, 1.5, 1.1], [301, -3.8, 1.6], [308, -0.8, 1.1],
  [329, 4.3, 1.5], [338, -3.8, 1.7], [373, 2.4, 1.6], [381, -5.1, 1.2],
  [399, -5.3, 1.4], [410, -2.5, 1.3], [435, 3.7, 1.6], [446, 0.9, 1.1],
  [467, -4.5, 1.4],
] as const).map(([z, offset, radius]) => ({ x: center(z) + offset, z, radius }));

const channel = { center, halfWidth, rapid, rocks, drift: 4.5, surge: 4.6 };
export const current = (x: number, z: number): Vec3 => riverCurrent(channel, x, z);
