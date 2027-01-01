import { noise, soundBank } from "@haffi/engine/audio/sound";
import { clamp, smoothstep } from "@haffi/engine/math";
import type { SnowFrame } from "./physics.ts";

/** Wind past the helmet, the base running over snow and the edge that cuts it. All of it stops in the air but the wind. */
export function mountainMix(context: AudioContext) {
  const mix = soundBank(context.destination, noise(context, 31));
  const wind = mix.layer(420, 0.5), base = mix.layer(240, 0.7, 0, 0.8), edge = mix.layer(2600, 0.7, 0, 1.2);
  let last: SnowFrame | undefined;
  return (s: SnowFrame) => {
    const rush = smoothstep(1, 20, s.speed), touching = s.airborne || s.fallen >= 0 ? 0 : 1, lean = Math.abs(s.edge);
    wind(0.05 + 0.34 * rush ** 2 * (s.airborne ? 1.15 : 1), 300 + 620 * rush);
    base(touching * (0.34 * rush + 0.1 * s.deep * rush), 190 + 260 * rush - 90 * s.deep);
    edge(touching * (1 - 0.5 * s.deep) * clamp(0.03 * rush + 0.42 * smoothstep(0.12, 0.8, lean) * rush + 0.5 * s.brake * smoothstep(0.5, 8, s.speed), 0, 0.6), 1900 + 1500 * rush + 700 * lean, Math.sign(s.edge) * -0.25 * smoothstep(0, 0.5, lean));
    if (last && last.elapsed < s.elapsed) {
      if (!last.airborne && s.airborne && s.fallen < 0) mix.burst(700, 1500, 0.35, 0.01, 0.16);
      if (last.airborne && !s.airborne) { mix.burst(190, 55, 0.7 + 1.2 * s.impact, 0.004, 0.3); mix.burst(1500, 500, 0.5 + 0.5 * s.impact, 0.01, 0.35); }
      if (s.falls > last.falls) mix.burst(900, 130, 1.3, 0.02, 0.8);
      if (s.passed > last.passed) mix.burst(1300, 1800, 0.27, 0.01, 0.28, 0, 22);
      if (s.trick && s.trick.id !== last.trick?.id) for (const [i, hz] of [880, 1318].entries()) mix.burst(hz, hz * 1.01, 0.3, 0.01 + 0.07 * i, 0.5, 0, 30);
    }
    last = s;
  };
}
