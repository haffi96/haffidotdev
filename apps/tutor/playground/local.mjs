import { readFile } from "node:fs/promises";

// The existing container has native CPU inference. The desktop server uses WASM.
const native = process.env.LINGUA_ORT === "cpu";
const ort = native ? await import("onnxruntime-node") : await import("onnxruntime-web/wasm");
const backend = native ? "cpu" : "wasm";
import espeak from "espeak-ng";
import { basicVoices, speechInput, synthesize } from "../src/synthesis.ts";
import { loadVoice, renderPhrase } from "../src/neural.ts";
import { isKokoroSpeaker, kokoroSpeakers, kokoroTextLimit } from "../src/voices.ts";
import { wav } from "../voices/wav.mjs";

if (!native) ort.env.wasm.numThreads = 1;
ort.env.logLevel = "error";
import { directory, paola, styles } from "./models.mjs";
export function pronunciation(language, text) {
  return phonemes(basicVoices[language], speechInput(language, text));
}

async function phonemes(voice, text) {
  const { FS } = await espeak({
    arguments: [
      "-q",
      "--ipa",
      "--phonout",
      "phones",
      "-v",
      voice,
      "--",
      text,
    ],
  });
  return new TextDecoder().decode(FS.readFile("phones")).trim().replace(/\s+/g, " ");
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
  const result = [];
  for (let i = 0; i < parts.length; i += 2) {
    const words = parts[i].trim();
    if (words) result.push(await phonemes(accent, words));
    if (parts[i + 1]) result.push(parts[i + 1] + " ");
  }
  return result.join("").trim().replaceAll("r", "ɹ").replaceAll("ʲ", "j").replaceAll("ɬ", "l");
}

export async function englishAudio(text, speaker) {
  const input = await englishPhones(text, speaker);
  return kokoro(input, kokoroSpeakers[speaker].style, false);
}

let session, vocab;
async function kokoro(input, voice, slow) {
  if (!styles.includes(voice)) throw Error("Invalid voice");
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
  const bytes = await readFile(directory + voice + ".bin");
  const style = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  const phones = input.replaceAll("tʃ", "ʧ").replaceAll("dʒ", "ʤ").replaceAll("g", "ɡ");
  const ids = Array.from(phones, (p) => vocab[p]).filter(Number.isInteger);
  if (!ids.length || ids.length > 510) throw Error("Invalid phoneme count");
  const start = ids.length * 256;
  const result = await session.run({
    input_ids: new ort.Tensor("int64", BigInt64Array.from([0, ...ids, 0], BigInt), [1, ids.length + 2]),
    style: new ort.Tensor("float32", style.slice(start, start + 256), [1, 256]),
    speed: new ort.Tensor("float32", [slow ? 0.68 : 0.95], [1]),
  });
  const data = result.waveform.data;
  const peak = data.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  if (!Number.isFinite(peak) || peak < 0.001) throw Error("No speech");
  return wav(
    data.map((x) => (x * 0.88) / peak),
    24000,
  );
}

const loaded = new Map();
export async function localAudio({ id, language, voice, text, ipa, slow = false }) {
  if (id === "basic") return synthesize(espeak, language, text, slow);
  if (id === "kokoro") return kokoro(ipa || (await pronunciation(language, text)), voice, slow);
  const italian = id === "paola";
  if (!loaded.has(id)) {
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
  const { pcm } = await renderPhrase(italian && ipa ? ipa : text, slow, async (part, speed) => {
    const input = id === "latin" || (italian && ipa) ? part : await pronunciation(language, part);
    return loaded.get(id)(input, speed);
  });
  return wav(pcm);
}

// Use the same pronunciation and audio as the playground.
export function exampleAudio(language, text, voice, slow) {
  return localAudio({ id: voice === "paola" ? "paola" : "kokoro", language, voice, text, slow });
}
