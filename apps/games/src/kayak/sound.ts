import { noise, soundBank } from "@haffi/engine/audio/sound";
import { rapid } from "./course.ts";
import type { KayakFrame } from "./physics.ts";

export function riverMix(context: AudioContext) {
  const mix = soundBank(context.destination, noise(context, 72));
  const wash = mix.layer(460, 0.6);
  const hiss = mix.layer(2100, 0.9, 0.2, 1.3);
  let last: KayakFrame | undefined;
  return (s: KayakFrame) => {
    const energy = rapid(s.position[2]);
    const submerged = Math.cos(s.bank) < 0;
    wash(0.28 + 0.24 * energy, submerged ? 115 : 330 + s.speed * 28);
    hiss(submerged ? 0 : 0.05 + 0.19 * energy + s.speed * 0.012);
    if (last && last.elapsed < s.elapsed) {
      for (const side of ["left", "right"] as const) {
        if (s[side] >= 0.1 && last[side] < 0.1) mix.burst(1950, 380, 0.65, 0.03, 0.42, side === "left" ? -0.8 : 0.8);
      }
      if (s.hits > last.hits) mix.burst(145, 45, 1.4, 0.006, 0.32);
      if (last.airborne && !s.airborne) mix.burst(2500, 130, 1, 0.055, 0.72);
      if (s.passed > last.passed) mix.burst(1300, 1800, 0.27, 0.01, 0.28, 0, 22);
    }
    last = s;
  };
}
