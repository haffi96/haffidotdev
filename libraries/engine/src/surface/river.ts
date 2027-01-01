import { clamp, smoothstep, type Vec3 } from "../math.ts";

/** A channel running downstream along +Z. Distances in metres. The same
 * samples drive drifting boats, the surface mesh and the foam on it. */
export type Boulder = { x: number; z: number; radius: number };
export type Channel = {
  center(z: number): number;
  halfWidth(z: number): number;
  rapid(z: number): number;
  rocks: readonly Boulder[];
  drift: number;
  surge: number;
};

/** Follow the same fraction of the channel through bends and constrictions.
 * Deflect round boulders and curl back upstream into their lee. */
export function riverCurrent(channel: Channel, x: number, z: number): Vec3 {
  const { center, halfWidth, rapid, rocks } = channel;
  const bank = clamp((x - center(z)) / halfWidth(z), -1, 1);
  const slope = center(z + 0.5) - center(z - 0.5) + bank * (halfWidth(z + 0.5) - halfWidth(z - 0.5));
  const flow = (channel.drift + channel.surge * rapid(z)) * (1 - 0.44 * bank ** 4);
  let dx = 0;
  let dz = flow;
  for (const rock of rocks) {
    const along = (z - rock.z) / rock.radius;
    if (along < -3 || along > 6) continue;
    const across = (x - rock.x) / rock.radius;
    if (Math.abs(across) > 3) continue;
    const bow = smoothstep(3, 1, Math.hypot(across, along));
    const lee = smoothstep(0, 1.7, along) * smoothstep(6, 2.3, along) * smoothstep(1.8, 0, Math.abs(across));
    dz *= 1 - 0.5 * bow - 1.22 * lee;
    dx += flow * (bow * 0.55 - 0.6 * lee) * clamp(across, -1, 1);
  }
  return [slope * dz + dx, 0, dz];
}
