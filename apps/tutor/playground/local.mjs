import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

// The existing container has native CPU inference. The desktop server uses WASM.
const native = process.env.LINGUA_ORT === "cpu";
const ort = native ? await import("onnxruntime-node") : await import("onnxruntime-web/wasm");
const backend = native ? "cpu" : "wasm";
import { chakobsaIPA } from "../src/chakobsa.ts";
import espeak from "espeak-ng";
import { basicVoices, speechInput, synthesize, wasmOptions } from "../src/synthesis.ts";
import { loadVoice, renderPhrase } from "../src/neural.ts";
import { isKokoroSpeaker, kokoroSpeakers, kokoroTextLimit } from "../src/voices.ts";
import { wav } from "../voices/wav.mjs";

if (!native) ort.env.wasm.numThreads = 1;
ort.env.logLevel = "error";
import { directory, paola, styles } from "./models.mjs";

const require = createRequire(import.meta.url);
let espeakModule;
export function espeakWasm() {
  return (espeakModule ??= readFile(require.resolve("espeak-ng/dist/espeak-ng.wasm"))
    .then((bytes) => WebAssembly.compile(bytes))
    .catch((error) => {
      espeakModule = undefined;
      throw error;
    }));
}

export async function pronunciation(language, text) {
  if (language === "chakobsa") return chakobsaIPA(text);
  return phonemes(basicVoices[language], speechInput(language, text));
}

async function runEspeak(options) {
  let fail;
  const aborted = new Promise((_, reject) => (fail = reject));
  return Promise.race([espeak({ ...wasmOptions(await espeakWasm(), fail), ...options }), aborted]);
}

async function phonemes(voice, text) {
  const { FS } = await runEspeak({
    arguments: ["-q", "--ipa", "--phonout", "phones", "-v", voice, "--", text],
  });
  return new TextDecoder().decode(FS.readFile("phones")).trim().replace(/\s+/g, " ");
}

// Batch multiple punctuation-separated clauses into one eSpeak run so multi-clause
// sentences don't pay multiple 18 MB WASM startups.
async function phonemeBatch(voice, clauses) {
  if (clauses.length <= 1) return clauses.length ? [await phonemes(voice, clauses[0])] : [];
  const { FS } = await runEspeak({
    preRun: [(module) => module.FS.writeFile("in.txt", clauses.join("\n\n"))],
    arguments: ["-q", "--ipa", "--phonout", "phones", "-v", voice, "-f", "in.txt"],
  });
  const lines = new TextDecoder()
    .decode(FS.readFile("phones"))
    .trim()
    .split("\n")
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter(Boolean);
  if (lines.length === clauses.length) return lines;
  const out = [];
  for (const clause of clauses) out.push(await phonemes(voice, clause));
  return out;
}

// eSpeak drops punctuation from IPA. Restore it for pauses and question intonation.
export async function englishPhones(text, speaker) {
  if (
    !isKokoroSpeaker(speaker) ||
    typeof text !== "string" ||
    !/[\p{L}\p{N}]/u.test(text) ||
    Array.from(text).length > kokoroTextLimit
  )
    throw new Error("Invalid English narration");
  const accent = kokoroSpeakers[speaker].style.startsWith("b") ? "en-gb" : "en-us";
  const clean = text.replace(/[\[\]\x00-\x1f]/g, " ").replace(/’/g, "'");
  const parts = clean.split(/([!?;:—…]+|[.,]+(?!\d))/u);
  const clauses = [];
  for (let i = 0; i < parts.length; i += 2) {
    const words = parts[i].trim().replace(/\s+/g, " ");
    if (words) clauses.push(words);
  }
  const transcribed = await phonemeBatch(accent, clauses);
  const result = [];
  let cursor = 0;
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i].trim()) result.push(transcribed[cursor++]);
    if (parts[i + 1]) result.push(parts[i + 1] + " ");
  }
  return result.join("").trim().replaceAll("r", "ɹ").replaceAll("ʲ", "j").replaceAll("ɬ", "l");
}

export async function englishAudio(text, speaker) {
  const input = await englishPhones(text, speaker);
  return kokoro(input, kokoroSpeakers[speaker].style, false);
}

let session, vocab;
const styleCache = new Map();
async function kokoroStyle(voice) {
  let style = styleCache.get(voice);
  if (!style) {
    const bytes = await readFile(directory + voice + ".bin");
    style = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    styleCache.set(voice, style);
  }
  return style;
}

async function kokoroSession() {
  vocab ??= JSON.parse(await readFile(directory + "tokenizer.json", "utf8")).model.vocab;
  session ??= await ort.InferenceSession.create(
    native
      ? Buffer.concat(
          await Promise.all(
            ["aa", "ab", "ac", "ad"].map((part) => readFile(directory + "kokoro-" + part)),
          ),
        )
      : await readFile(directory + "model.onnx"),
    {
      executionProviders: [backend],
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
    },
  );
  return { session, vocab };
}

async function kokoro(input, voice, slow) {
  if (!styles.includes(voice)) throw Error("Invalid voice");
  const [{ session: active, vocab: map }, style] = await Promise.all([
    kokoroSession(),
    kokoroStyle(voice),
  ]);
  const phones = input.replaceAll("tʃ", "ʧ").replaceAll("dʒ", "ʤ").replaceAll("g", "ɡ");
  const ids = Array.from(phones, (p) => map[p]).filter(Number.isInteger);
  if (!ids.length || ids.length > 510) throw Error("Invalid phoneme count");
  const start = ids.length * 256;
  const result = await active.run({
    input_ids: new ort.Tensor("int64", BigInt64Array.from([0, ...ids, 0], BigInt), [1, ids.length + 2]),
    style: new ort.Tensor("float32", style.slice(start, start + 256), [1, 256]),
    speed: new ort.Tensor("float32", [slow ? 0.68 : 0.95], [1]),
  });
  const data = result.waveform.data;
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    const abs = Math.abs(data[i]);
    if (abs > peak) peak = abs;
  }
  if (!Number.isFinite(peak) || peak < 0.001) throw Error("No speech");
  return wav(data, 24000, 0.88 / peak);
}

const loaded = new Map();
async function loadPiper(id, language) {
  if (!loaded.has(id)) {
    const italian = id === "paola";
    const path = italian ? directory + paola : (native ? "models/" : ".wrangler/voices/") + language;
    const vocabulary = JSON.parse(await readFile(path + ".json", "utf8"));
    const model = await readFile(italian ? path : path + ".onnx");
    // Paola uses the same Piper input format as Búi.
    loaded.set(
      id,
      await loadVoice(
        italian ? "norse" : language,
        model,
        vocabulary.phoneme_id_map ?? vocabulary,
        ort,
        backend,
      ),
    );
  }
  return loaded.get(id);
}

export async function warmLocal() {
  await espeakWasm();
  await loadPiper("paola", "norse");
  await kokoroSession();
}

export async function localAudio({ id, language, voice, text, ipa, slow = false }) {
  if (id === "basic") return synthesize(espeak, language, text, slow, await espeakWasm());
  if (id === "kokoro") return kokoro(ipa || (await pronunciation(language, text)), voice, slow);
  const italian = id === "paola";
  const engine = await loadPiper(id, language);
  const { pcm } = await renderPhrase(italian && ipa ? ipa : text, slow, async (part, speed) => {
    const input = id === "latin" || (italian && ipa) ? part : await pronunciation(language, part);
    return engine(input, speed);
  });
  return wav(pcm);
}

// Use the same pronunciation and audio as the playground.
export function exampleAudio(language, text, voice, slow) {
  return localAudio({ id: voice === "paola" ? "paola" : "kokoro", language, voice, text, slow });
}
