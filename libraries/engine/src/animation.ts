/** Regularly sampled scalar channels. Angles should be unwrapped when baking. */
export type Clip<K extends string> = { fps: number; tracks: Record<K, readonly number[]> };

/** Accumulate a pose offset at elapsed seconds, or at a 0..1 phase for input-driven gestures.
 * Samples between frames are linear. A held clip stays on its final key.
 */
export const blendClip = <K extends string>(
  out: Record<NoInfer<K>, number>, clip: Clip<K>, time: number, weight = 1, normalized = false,
) => {
  if (time < 0 || weight === 0) return;
  for (const key in clip.tracks) {
    const samples = clip.tracks[key];
    const last = samples.length - 1;
    if (last < 0) continue;
    const frame = Math.min(last, time * (normalized ? last : clip.fps));
    const i = Math.floor(frame);
    const a = samples[i]!;
    out[key] += weight * (a + (frame - i) * (samples[Math.min(i + 1, last)]! - a));
  }
};
