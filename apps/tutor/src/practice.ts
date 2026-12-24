import { expressions } from "./chakobsa.ts";
import { sampleRate, validNote } from "./voice-note.ts";

export const practiceSeconds = 6;
// Allow a little extra time for the MediaRecorder stop event and codec padding.
export const maxPracticeBytes = 44 + 2 * sampleRate * (practiceSeconds + 0.5);
export type Expression = keyof typeof expressions;
export const phrases = Object.keys(expressions) as Expression[];

export function practiceTarget(text: string) {
  const clean = text.trim().replace(/[.!?,…]+$/, "").trim().replace(/\s+/g, " ").toLowerCase();
  return phrases.find((phrase) => phrase.toLowerCase() === clean);
}

// Only process a single short take. Keep quiet consonants around the active
// region and at least 1.8 seconds of context for the shortest expressions.
export function practiceSamples(bytes: Uint8Array) {
  if (bytes.length > maxPracticeBytes || !validNote(bytes)) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const pcm = new Float32Array((bytes.length - 44) / 2);
  let first = pcm.length;
  let last = -1;
  for (let i = 0; i < pcm.length; i++) {
    const sample = view.getInt16(44 + i * 2, true) / 32768;
    pcm[i] = sample;
    if (Math.abs(sample) > 0.015) {
      first = Math.min(first, i);
      last = i;
    }
  }
  if (last - first < 0.1 * sampleRate) return;
  const start = Math.max(0, first - 0.25 * sampleRate);
  const end = Math.min(pcm.length, Math.max(start + 1.8 * sampleRate, last + 0.35 * sampleRate));
  const audio = pcm.subarray(Math.max(0, Math.min(start, end - 1.8 * sampleRate)), end);
  const mean = audio.reduce((sum, sample) => sum + sample, 0) / audio.length;
  const variance = audio.reduce((sum, sample) => sum + (sample - mean) ** 2, 0) / audio.length;
  if (variance < 0.00001) return;
  const scale = Math.sqrt(variance + 1e-7);
  return audio.map((sample) => (sample - mean) / scale);
}

export function decodePhones(logits: Float32Array, width: number, tokens: string[]) {
  let previous = -1;
  let phones = "";
  for (let offset = 0; offset < logits.length; offset += width) {
    let best = 0;
    for (let i = 1; i < width; i++) {
      if (logits[offset + i]! > logits[offset + best]!) best = i;
    }
    // CTC collapses consecutive repeats before dropping the blank (token zero).
    if (best !== previous && best !== 0) phones += tokens[best];
    previous = best;
  }
  return phones;
}

function distance(input: string, target: string) {
  const row = Array.from({ length: target.length + 1 }, (_, i) => i);
  for (const sound of input) {
    let diagonal = row[0]!;
    row[0] = diagonal + 1;
    for (let i = 1; i <= target.length; i++) {
      const above = row[i]!;
      row[i] = Math.min(above + 1, row[i - 1]! + 1, diagonal + Number(sound !== target[i - 1]));
      diagonal = above;
    }
  }
  return row[target.length]!;
}

const candidates = phrases.map((phrase) => ({
  phrase,
  phones: expressions[phrase].replace(/[ˈ ]/g, ""),
}));

// Compare all expressions independently of the requested one. The provisional
// cutoff comes from reference clips, not a calibrated pronunciation score.
export function matchExpression(input: string): Expression | null {
  if (!input || input.length > 64) return null;
  const [first, second] = candidates
    .map(({ phrase, phones }) => ({
      phrase,
      edits: distance(input, phones),
      length: Math.max(input.length, phones.length),
    }))
    .sort((a, b) => a.edits - b.edits);
  if (!first || first.edits === second?.edits || first.edits / first.length > 0.6) return null;
  return first.phrase;
}
