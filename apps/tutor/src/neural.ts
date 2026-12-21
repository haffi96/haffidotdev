import type * as Ort from "onnxruntime-web/wasm";
import type { Language } from "./languages";
import type { Engine } from "./synthesis";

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
  language: Language,
  words: string,
  wasmBinary?: ArrayBuffer,
) {
  const instance = await engine({
    wasmBinary,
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
  });
  return new TextDecoder().decode(instance.FS.readFile("phones")).trim().replace(/\s+/g, " ");
}

export async function loadVoice(
  language: Language,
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
    return Float32Array.from(data, (sample) => (sample * 0.88) / peak);
  };
}

export async function renderPhrase(
  phrase: string,
  slow: boolean,
  voice: (text: string, slow: boolean) => Promise<Float32Array>,
) {
  const clips = [];
  for (const text of speechSegments(phrase)) clips.push(await voice(text, slow));
  const pcm = new Float32Array(clips.reduce((length, clip) => length + clip.length, 0));
  let offset = 0;
  for (const clip of clips) {
    pcm.set(clip, offset);
    offset += clip.length;
  }
  return pcm;
}
