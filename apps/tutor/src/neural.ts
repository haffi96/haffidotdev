import type * as Ort from "onnxruntime-web/wasm";
import type { LinguaLanguage } from "./languages";
import { wasmOptions, type Engine, type WasmSource } from "./synthesis.ts";

type Vocabulary = Record<string, number | number[]>;

// Limit peak memory on mobile by decoding a few words at a time.
export function speechSegments(phrase: string) {
  const parts: string[] = [];
  for (const word of phrase.trim().split(/\s+/)) {
    const last = parts.at(-1);
    if (word.length > 90) throw new Error("Word too long for neural voice");
    if (last && last.length + word.length < 90) parts[parts.length - 1] += " " + word;
    else parts.push(word);
  }
  return parts;
}

export function latinTokens(text: string, vocab: Vocabulary) {
  // This VITS checkpoint uses unmarked vowels. Its tokenizer drops marked vowels entirely.
  const words = text
    .toLowerCase()
    .replaceAll("æ", "ae")
    .replaceAll("œ", "oe")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("j", "i")
    .replaceAll("k", "c")
    .replace(/[^a-z]+/g, " ")
    .trim();
  const ids = [0];
  for (const letter of words) {
    const id = vocab[letter];
    if (typeof id === "number") ids.push(id, 0);
  }
  return ids;
}

export async function phonemes(
  engine: Engine,
  language: LinguaLanguage,
  words: string,
  wasm?: WasmSource,
) {
  let fail!: (error: unknown) => void;
  const aborted = new Promise<never>((_, reject) => (fail = reject));
  const instance = await Promise.race([
    engine({
      ...wasmOptions(wasm, fail),
      arguments: [
        "-q",
        "--ipa",
        "--phonout",
        "phones",
        "-v",
        language === "norse" ? "is" : "fa",
        "--",
        words,
      ],
    }),
    aborted,
  ]);
  return new TextDecoder().decode(instance.FS.readFile("phones")).trim().replace(/\s+/g, " ");
}

export async function loadVoice(
  language: LinguaLanguage,
  model: Uint8Array,
  vocabulary: Vocabulary,
  { InferenceSession, Tensor }: typeof Ort,
  provider: "wasm" | "cpu",
) {
  const session = await InferenceSession.create(model, {
    executionProviders: [provider],
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    logSeverityLevel: 3,
  });
  const latin = language === "latin";
  return async (input: string, slow: boolean) => {
    const ids = latin ? latinTokens(input, vocabulary) : [1, 0];
    if (!latin) {
      for (const symbol of input) {
        const values = vocabulary[symbol];
        if (Array.isArray(values)) ids.push(...values, 0);
      }
      ids.push(2);
    }
    if (ids.length < (latin ? 3 : 4) || ids.length > 600) throw new Error("Unsupported speech input");
    const tokens = new Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]);
    const result = latin
      ? await session.run({
          ids: tokens,
          rate: new Tensor("float32", [slow ? 0.72 : 1], []),
        })
      : await session.run({
          input: tokens,
          input_lengths: new Tensor("int64", [BigInt(ids.length)], [1]),
          scales: new Tensor("float32", [0.5, slow ? 1.55 : 1.1, 0.25], [3]),
        });
    const data = result[latin ? "waveform" : "output"]!.data as Float32Array;
    let peak = 0;
    for (const sample of data) peak = Math.max(peak, Math.abs(sample));
    if (!Number.isFinite(peak) || peak < 0.001) throw new Error("Invalid audio");
    const samples = Float32Array.from(data, (sample) => (sample * 0.88) / peak);
    const space = vocabulary[" "];
    const durations = result.frames?.data as Float32Array | undefined;
    const starts =
      durations && frameStarts(ids, Array.isArray(space) ? space[0] : space, durations, samples.length);
    return { samples, starts };
  };
}

// VITS expands each input token into this many decoder frames. A word begins
// after the preceding space and its interleaved blank. Keep sample offsets
// until all segments have been joined to avoid rounding drift.
export function frameStarts(
  ids: number[],
  space: number | undefined,
  frames: Float32Array,
  length: number,
) {
  if (frames.length !== ids.length || space === undefined) return;
  const starts = [0];
  let total = 0;
  for (let i = 0; i < frames.length; i++) {
    if (i >= 2 && ids[i - 2] === space) starts.push(total);
    total += frames[i]!;
  }
  if (!total || length % total !== 0) return;
  return starts.map((frame) => frame * (length / total));
}

export async function renderPhrase(
  phrase: string,
  slow: boolean,
  voice: (text: string, slow: boolean) => Promise<{ samples: Float32Array; starts?: number[] }>,
) {
  const clips = [];
  for (const text of speechSegments(phrase)) clips.push(await voice(text, slow));
  const pcm = new Float32Array(clips.reduce((length, clip) => length + clip.samples.length, 0));
  let offset = 0;
  const starts: number[] = [];
  for (const clip of clips) {
    pcm.set(clip.samples, offset);
    if (clip.starts) starts.push(...clip.starts.map((sample) => (sample + offset) / 22050));
    offset += clip.samples.length;
  }
  return { pcm, starts: clips.every((clip) => clip.starts) ? starts : undefined };
}
