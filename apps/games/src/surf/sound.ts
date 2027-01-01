/** The worker measures the ride. Only the page needs access to Web Audio. */
import { noise, soundBank } from "@haffi/engine/audio/sound";
import { clamp, random, smoothstep } from "@haffi/engine/math";
import type { Surfer } from "./surfer.ts";

export const soundFrame = (s: Surfer) => {
  const b = s.board;
  const air = b.airborne ? b.air : 0;
  return {
    speed: smoothstep(2, 18, b.speed),
    cover: s.enclosure,
    rail: smoothstep(0.4, 2.55, Math.abs(b.turning) + Math.abs(b.slip) * 0.45 + Math.max(0, b.load - 1) * 0.5),
    pan: clamp(-s.lean * 0.65, -1, 1),
    hand: s.skim,
    pump: s.pump,
    kick: b.airborne && s.kick < 1,
    // Air rushes past the ears as a turning board cuts across the wind.
    spin: b.airborne ? smoothstep(2.5, 7, Math.hypot(...b.spin)) * (1 - b.nose[0] ** 2) : 0,
    air, launch: s.sent, impact: b.impact, fall: !b.manned,
  };
};
export type SoundFrame = ReturnType<typeof soundFrame>;

/** A scatter of tiny rising resonances in the foam. Bake once, rather than
 * creating an oscillator for every droplet on a phone. */
const bubbles = (context: BaseAudioContext) => {
  const next = random(741);
  const buffer = context.createBuffer(1, 96000, 48000);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < 950; i++) {
    const start = Math.floor(next() * data.length);
    const step = 2 * Math.PI * (650 + 4400 * next() ** 2) / buffer.sampleRate;
    const size = 0.03 + next() ** 3 * 0.36;
    const count = Math.ceil(95 / step);
    for (let j = 0; j < count; j++) {
      const t = j / count;
      const k = (start + j) % data.length;
      const envelope = (1 - t) * (1 - t) * (1 - t);
      data[k] = data[k]! + size * Math.sin(step * j * (1 + t * 0.28)) * envelope;
    }
  }
  return buffer;
};

export const surfMix = (context: BaseAudioContext, destination: AudioNode = context.destination) => {
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 6;
  limiter.ratio.value = 10;
  limiter.connect(destination);
  const wash = soundBank(limiter, noise(context, 430), 204);
  const foam = soundBank(limiter, bubbles(context), 52);
  const surf = wash.layer(175, 0.65, -0.45);
  const shore = wash.layer(520, 0.6, 0.45, 0.87);
  const tube = wash.layer(120, 1.35, 0, 0.78);
  const hull = wash.layer(1100, 0.75, 0, 1.08);
  const carve = wash.layer(3100, 0.82, 0, 1.18);
  const hand = foam.layer(2600, 0.65, -0.66, 1.36);
  const spray = wash.layer(3800, 0.7, -0.66, 1.04);
  const wind = wash.layer(450, 0.8, 0, 0.95);
  let previous: SoundFrame | undefined;
  return (f: SoundFrame) => {
    const time = context.currentTime;
    const swell = 0.5 + 0.3 * Math.sin(time * 1.32) + 0.2 * Math.sin(time * 2.14);
    const contact = f.air || f.fall ? 0 : f.speed;
    const air = smoothstep(0, 0.22, f.air);
    const rush = f.fall ? 0 : air;
    const turn = Math.max(f.rail, f.pump);
    const deep = f.fall ? 1 : f.cover;
    // The break swells on one side. High frequencies drop away inside the lip.
    surf((0.23 + 0.13 * swell) * (1 - rush * 0.64), 150 + 85 * swell, -0.48, 0.15);
    shore((0.13 + 0.08 * (1 - swell)) * (1 - deep * 0.77), 550 + 310 * swell, 0.55, 0.18);
    tube(deep * (0.52 + 0.14 * swell), f.fall ? 84 : 125 + 75 * deep, -0.12, 0.09);
    hull(contact * (0.36 - 0.17 * deep), 730 + 1350 * f.speed - 550 * deep, f.pan * 0.45);
    carve(contact * (0.08 + 0.59 * turn), 1700 + 2700 * turn, f.pan, 0.054);
    hand(f.hand * contact * 0.37, 3400 + 950 * f.speed, -0.66, 0.022);
    spray(f.hand * contact * 0.26, 3900, -0.66, 0.022);
    wind(rush * (0.34 + f.spin * 0.42), 420 + rush * 310 + 1230 * f.spin, f.pan);

    const last = previous;
    previous = f;
    if (!last || last.fall) return;
    if (f.fall) {
      wash.burst(650, 64, 2.3, 0.026, 1.8);
      wash.burst(4700, 340, 1.1, 0.072, 1.45, -0.28);
      foam.burst(1800, 320, 1.45, 0.11, 2.1, 0.29);
      return;
    }
    if (f.pump > 0.4 && last.pump <= 0.4) wash.burst(420, 3200, 0.79, 0.082, 0.56, f.pan);
    if (f.launch && !last.launch) wash.burst(670, 5700, 1.15, 0.066, 0.66, f.pan);
    if (f.kick && !last.kick) wash.burst(2700, 360, 0.96, 0.13, 0.71, -0.26);
    if (last.kick && !f.kick && f.air) {
      wash.burst(470, 150, 1.6, 0.004, 0.23, 0.12, 2.1);
      wash.burst(2500, 1200, 0.72, 0.002, 0.11);
    }
    if (!f.air && last.air > 0.1) {
      const power = 0.24 + 0.76 * smoothstep(1, 10, f.impact);
      wash.burst(310, 74, 2.1 * power, 0.009, 0.44);
      wash.burst(3800, 1100, 1.14 * power, 0.028, 0.96, f.pan);
      foam.burst(2200, 840, 0.98 * power, 0.044, 1.05, -f.pan);
    }
  };
};
