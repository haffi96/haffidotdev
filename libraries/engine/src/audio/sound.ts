import { random } from "../math.ts";

/** Seeded, seamless pink noise. Equal energy in each octave lets a moving filter
 * sweep from a rumble to a hiss without large changes of volume. */
export const noise = (context: BaseAudioContext, seed: number) => {
  const next = random(seed);
  const buffer = context.createBuffer(1, 48000 * 4, 48000);
  const samples = buffer.getChannelData(0);
  for (let stride = 1; stride <= 256; stride *= 2) {
    const first = next() - 0.5;
    let from = first;
    for (let i = 0; i < samples.length; i += stride) {
      const to = i + stride === samples.length ? first : next() - 0.5;
      for (let j = 0; j < stride; j++)
        samples[i + j] = samples[i + j]! + (from + (to - from) * (j / stride)) * 0.28;
      from = to;
    }
  }
  return buffer;
};

/** A bank of voices sharing a source buffer. Owns no timers or game state.
 * Closing the session's AudioContext releases the loops along with the mix. */
export const soundBank = (destination: AudioNode, buffer: AudioBuffer, seed = 1) => {
  const context = destination.context;
  const next = random(seed);
  const voice = (hz: number, q: number, pan: number, rate: number) => {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = hz;
    filter.Q.value = q;
    const gain = context.createGain();
    gain.gain.value = 0;
    const panner = context.createStereoPanner();
    panner.pan.value = pan;
    source.connect(filter).connect(gain).connect(panner).connect(destination);
    source.start(context.currentTime, next() * buffer.duration);
    return { source, level: gain.gain, frequency: filter.frequency, pan: panner.pan };
  };
  return {
    /** Loops start silent. Smooth across sparse physics updates on the audio clock. */
    layer(hz: number, q: number, pan = 0, rate = 1) {
      const v = voice(hz, q, pan, rate);
      return (level: number, frequency = hz, position = pan, slew = 0.045) => {
        const now = context.currentTime;
        v.level.setTargetAtTime(level, now, slew);
        v.frequency.setTargetAtTime(frequency, now, slew);
        v.pan.setTargetAtTime(position, now, slew);
      };
    },
    /** A short, filtered transient with a pitch sweep and exponential tail. */
    burst(from: number, to: number, gain: number, attack: number, duration: number, pan = 0, q = 0.8) {
      const v = voice(from, q, pan, 1);
      const now = context.currentTime;
      v.frequency.setValueAtTime(from, now);
      v.frequency.exponentialRampToValueAtTime(to, now + duration);
      v.level.setValueAtTime(0, now);
      v.level.linearRampToValueAtTime(gain, now + attack);
      v.level.exponentialRampToValueAtTime(0.0001, now + duration);
      v.source.stop(now + duration);
    },
  };
};

/** Lazily create a mix from a play or unmute gesture. A blocked audio device
 * should leave the game playable. Hidden pages retain a suspended session. */
export const audioSession = <T>(create: (context: AudioContext) => (frame: T) => void) => {
  let context: AudioContext | undefined;
  let mix: ((frame: T) => void) | undefined;
  const stop = () => {
    mix = undefined;
    if (context) void context.close().catch(() => {});
    context = undefined;
  };
  const resume = () => {
    if (context && context.state !== "running") void context.resume().catch(() => {});
  };
  return {
    start() {
      if (!context) {
        try {
          context = new AudioContext({ latencyHint: "interactive" });
          resume();
          mix = create(context);
        } catch {
          stop();
        }
      }
      return !!mix;
    },
    update(frame: T) { mix?.(frame); },
    pause(hidden: boolean) {
      if (!hidden) resume();
      else if (context) void context.suspend().catch(() => {});
    },
    resume,
    stop,
  };
};
