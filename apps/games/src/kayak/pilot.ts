/** Paddles the course without a player, for recordings and for checking that a clean run is possible. */
import { clamp, lerp, qRotate } from "@haffi/engine/math";
import { center, current, gates, halfWidth, LENGTH, rocks } from "./course.ts";
import type { KayakFrame, KayakInput } from "./physics.ts";

/** A smooth line through every gate and round every boulder: metres from mid-channel, one entry per metre. */
const line = (() => {
  const length = LENGTH + 20;
  const offsets = Array.from({ length }, (_, z) => {
    const i = gates.findIndex((g) => g.z >= z), b = gates[i], a = gates[i - 1];
    const at = (g: typeof a) => g ? g.x - center(g.z) : 0;
    return lerp(at(a), at(b), clamp((z - (a?.z ?? 0)) / ((b?.z ?? LENGTH) - (a?.z ?? 0)), 0, 1));
  });
  // Each boulder is passed on one side for good: whichever the rough line is nearer, if there is water there.
  const pass = rocks.map((r) => {
    const off = r.x - center(r.z), room = halfWidth(r.z) - r.radius - 2.4;
    return Math.abs(off) > room ? -Math.sign(off) : Math.sign(offsets[r.z]! - off) || 1;
  });
  for (let round = 0; round < 500; round++) {
    for (let z = 1; z < length - 1; z++) offsets[z] = offsets[z]! * 0.2 + (offsets[z - 1]! + offsets[z + 1]!) * 0.4;
    rocks.forEach((r, i) => {
      for (let z = r.z - 3; z <= r.z + 3; z++) {
        const clear = r.x - center(r.z) + pass[i]! * (r.radius + 1.35) * Math.sqrt(1 - ((z - r.z) / 4) ** 2);
        offsets[z] = pass[i]! > 0 ? Math.max(offsets[z]!, clear) : Math.min(offsets[z]!, clear);
      }
    });
    for (const g of gates) {
      const mid = g.x - center(g.z), room = g.halfWidth * 0.55;
      offsets[g.z] = clamp(offsets[g.z]!, mid - room, mid + room);
    }
  }
  return offsets;
})();
const along = (z: number) => center(z) + line[clamp(Math.round(z), 0, line.length - 1)]!;

export function pilot(s: KayakFrame): KayakInput {
  const [x, , z] = s.position;
  const reach = 1.5 + s.speed * 0.4;
  const nose = qRotate(s.rotation, [0, 0, 1]);
  const drift = current(x, z + 1)[0] * 0.3;
  const error = along(z) - x;
  const off = Math.atan2(along(z + reach) - x + error * 0.35 - drift, reach) - Math.atan2(nose[0], nose[2]);
  return { left: off < 0.06, right: off > -0.06, back: false, roll: s.capsized };
}
