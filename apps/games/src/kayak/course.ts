import { smoothstep, type Vec3 } from "@haffi/engine/math";
import { riverCurrent } from "@haffi/engine/surface/river";

export const LENGTH = 480;
export const center = (z: number) => smoothstep(12, 60, z) * (6 * Math.sin(z * 0.032) + 2.2 * Math.sin(z * 0.064));
export const halfWidth = (z: number) => 9.6 + 1.4 * Math.sin(z * 0.052) + 0.8 * Math.cos(z * 0.089);
export const drops = [
  { z: 103, height: 1.8, length: 6 },
  { z: 222, height: 2.7, length: 6.5 },
  { z: 352, height: 3.6, length: 7 },
];

export function rapid(z: number) {
  let energy = 0;
  for (const drop of drops) {
    const d = z - drop.z;
    energy += smoothstep(-28, 2, d) * smoothstep(51, 15, d);
  }
  return energy;
}

/** Base surface including the stationary wave train at the foot of each drop. */
export function bedHeight(x: number, z: number) {
  let h = -0.023 * z;
  for (const drop of drops) {
    const d = (z - drop.z) / drop.length;
    h -= drop.height * smoothstep(0, 1, d);
    if (d > 1 && d < 3) h += 0.32 * Math.sin((d - 1) * Math.PI * 4) * (3 - d) * 0.5;
  }
  return h + 0.09 * rapid(z) * Math.sin(z * 0.94 + x * 0.75);
}

export const height = (x: number, z: number, time = 0) =>
  bedHeight(x, z) + (0.028 + 0.10 * rapid(z)) * (
    Math.sin(z * 1.7 + x * 1.3 - 5.2 * time) + 0.58 * Math.sin(z * 2.5 - x * 1.8 - 6.3 * time)
  );

// Course positions are offsets from the middle of the channel, +X on river left.
export const gates = ([
  [27, 0, 3.4], [61, 3, 3], [91, -3.4, 2.8], [134, -3.7, 2.8],
  [174, 3.5, 2.7], [209, -3.4, 2.6], [253, 3.4, 2.7], [286, -3.2, 2.5],
  [320, 3.5, 2.5], [344, 0, 2.6], [389, -3.3, 2.7], [423, 3.4, 2.5], [458, -3.2, 2.5],
] as const).map(([z, offset, halfWidth]) => ({ x: center(z) + offset, z, halfWidth }));

export const rocks = ([
  [44, -5, 1.4], [72, 4.8, 1.5], [81, -5.7, 1], [98, 4.6, 1.3],
  [121, -6.5, 1.4], [127, 3.8, 1.3], [154, -2, 1.3], [159, 6.2, 1.1],
  [186, 5.5, 1.5], [197, 1.8, 1.1], [216, 5, 1.7], [239, -3.2, 1.4],
  [265, 5.2, 1.2], [276, 0.8, 1.1], [301, -4.3, 1.5], [308, -0.9, 1.1],
  [329, 5, 1.4], [338, -4.2, 1.7], [373, 2.6, 1.5], [381, -6, 1.1],
  [398, -4.8, 1.3], [411, -0.8, 1.3], [435, 4.2, 1.5], [446, 1, 1],
  [467, -5.2, 1.3],
] as const).map(([z, offset, radius]) => ({ x: center(z) + offset, z, radius }));

const channel = { center, halfWidth, rapid, rocks, drift: 3.65, surge: 3.7 };
export const current = (x: number, z: number): Vec3 => riverCurrent(channel, x, z);
