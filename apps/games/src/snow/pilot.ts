/** Rides the run without a player, for recordings and for checking that it can be ridden well. */
import { clamp, qRotate } from "@haffi/engine/math";
import { center, gates, kickers } from "./piste.ts";
import type { SnowFrame, SnowInput } from "./physics.ts";

/** What it does over each jump in turn: how long to hold the spin, which way, and the grab. */
const SHOW: [spin: number, seconds: number, pace: number][] = [[0, 0, 1], [1, 0.3, 0], [0, 0, -1], [-1, 0.55, 0], [0, 0, 1], [1, 0.5, -1], [-1, 0.95, 1]];

export function pilot(s: SnowFrame): SnowInput {
  const [x, , z] = s.position;
  if (s.airborne) {
    const i = kickers.findLastIndex((k) => k.z < z + 2), [spin, seconds, pace] = SHOW[i] ?? SHOW[0]!;
    if (!kickers[i] || z - kickers[i]!.z > 45) return { steer: 0, pace: 0, jump: false };
    return { steer: s.air < seconds ? spin : 0, pace: s.air > 0.18 && s.above > 0.5 ? pace : 0, jump: false };
  }
  const gate = gates.find((g) => g.z > z + 1), lip = kickers.find((k) => k.z > z - 0.5);
  const next = lip && (!gate || lip.z < gate.z) ? lip : gate;
  const ahead = 5 + s.speed * 0.55;
  const to = next && next.z - z < 60 ? { x: next.x, z: next.z } : { x: center(z + 25), z: z + 25 };
  const share = clamp(ahead / Math.max(to.z - z, ahead), 0, 1);
  const aim = { x: x + (to.x - x) * share, z: z + Math.min(ahead, Math.max(2, to.z - z)) };
  const nose = qRotate(s.rotation, [0, 0, 1]);
  const off = Math.atan2(aim.x - x, aim.z - z) - Math.atan2(nose[0], nose[2]);
  const near = lip ? lip.z - z : 99;
  return { steer: clamp(off * 3.4, -1, 1), pace: 0, jump: near < 9 && near > s.speed * 0.02 };
}
