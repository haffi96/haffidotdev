// Fallback for audio without usable word boundaries. Estimate the starts from
// the voiced frames of each decoded clip so silence doesn't advance the text.
export function wordStarts(samples: Float32Array, sampleRate: number, words: string[]) {
  if (words.length < 2) return words.map(() => 0);
  const step = Math.max(1, Math.round(sampleRate / 100));
  const frameCount = Math.ceil(samples.length / step);
  const energy = new Float64Array(frameCount);
  let peak = 0;
  for (let frame = 0, i = 0; i < samples.length; frame++, i += step) {
    let sum = 0;
    const end = Math.min(i + step, samples.length);
    for (let j = i; j < end; j++) {
      const s = samples[j]!;
      sum += s * s;
    }
    if (sum > peak) peak = sum;
    energy[frame] = sum;
  }
  const threshold = peak * 0.0005;
  const voiced: number[] = [];
  for (let i = 0; i < frameCount; i++) {
    if (energy[i]! >= threshold) voiced.push(i);
  }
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

// Match the recognizer's output to the original text. A missing word (often
// a name) can be interpolated, but an insertion mustn't shift every
// subsequent word. Keep only reliable anchors and interpolate skipped words.
export function alignWords(text: string, heard: { word?: string; start?: number; end?: number }[]) {
  const normalize = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const words = Array.from(new Intl.Segmenter("en", { granularity: "word" }).segment(text))
    .filter((item) => item.isWordLike)
    .map((item) => normalize(item.segment));
  if (!words.length || !heard.length || heard.length > 1000) return;
  if (heard.some((item) => !Number.isFinite(item.start))) return;
  const transcript = heard.map((item) => normalize(item.word ?? ""));
  const rows = Array.from({ length: words.length + 1 }, () => new Uint16Array(heard.length + 1));
  for (let i = 1; i <= words.length; i++) {
    for (let j = 1; j <= heard.length; j++) {
      rows[i]![j] =
        words[i - 1] === transcript[j - 1]
          ? rows[i - 1]![j - 1]! + 1
          : Math.max(rows[i - 1]![j]!, rows[i]![j - 1]!);
    }
  }
  if (rows[words.length]![heard.length]! < words.length / 2) return;
  const starts = new Array<number>(words.length);
  let i = words.length,
    j = heard.length;
  while (i && j) {
    if (words[i - 1] === transcript[j - 1]) {
      starts[--i] = heard[--j]!.start!;
    } else if (rows[i - 1]![j]! > rows[i]![j - 1]!) i--;
    else j--;
  }
  const end = heard.at(-1)?.end;
  if (!end) return;
  starts[0] ??= 0;
  for (let left = 0; left < starts.length; ) {
    let right = left + 1;
    while (right < starts.length && starts[right] === undefined) right++;
    const step = ((starts[right] ?? end) - starts[left]!) / (right - left);
    for (let k = left + 1; k < right; k++) starts[k] = starts[left]! + step * (k - left);
    left = right;
  }
  return starts;
}
