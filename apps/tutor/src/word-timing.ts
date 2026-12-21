// These voices return audio without word boundaries. Estimate the starts from
// the voiced frames of each decoded clip so silence doesn't advance the text.
export function wordStarts(samples: Float32Array, sampleRate: number, words: string[]) {
  if (words.length < 2) return words.map(() => 0);
  const step = Math.max(1, Math.round(sampleRate / 100));
  const energy: number[] = [];
  let peak = 0;
  for (let i = 0; i < samples.length; i += step) {
    let sum = 0;
    const end = Math.min(i + step, samples.length);
    for (let j = i; j < end; j++) sum += samples[j]! ** 2;
    peak = Math.max(peak, sum);
    energy.push(sum);
  }
  const voiced = energy.flatMap((level, i) => (level >= peak * 0.0005 ? [i] : []));
  if (!voiced.length) return words.map(() => 0);

  // Short function words still take time. Longer words take progressively
  // more, but twice the letters rarely means twice the duration.
  const weights = words.map((word) => 1 + Math.min(14, word.replace(/\p{M}/gu, "").length) * 0.55);
  const total = weights.reduce((a, b) => a + b, 0);
  let used = 0;
  let last = -1;
  return weights.map((weight, index) => {
    const target = Math.floor((voiced.length * used) / total);
    used += weight;
    // Snap to a nearby break in the audio. Bound the search to keep adjacent
    // words in order and avoid drifting across an entire short word.
    const radius = Math.floor(Math.min(12, (voiced.length / total) * 0.7));
    let frame = voiced[target]!;
    let best = 0;
    for (
      let i = Math.max(1, target - radius);
      index && i <= Math.min(voiced.length - 1, target + radius);
      i++
    ) {
      const gap = voiced[i]! - voiced[i - 1]! - 1;
      const score = Math.min(gap, 16) - Math.abs(i - target);
      if (score > best && voiced[i]! > last) {
        frame = voiced[i]!;
        best = score;
      }
    }
    last = Math.max(last, frame);
    return (last * step) / sampleRate;
  });
}
