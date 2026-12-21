import * as ort from "onnxruntime-web/wasm";
import type { LinguaLanguage } from "./languages";
import { loadVoice, phonemes, renderPhrase } from "./neural";
import { speechInput, type Engine } from "./synthesis";

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("/speech/", location.href).href;
const worker = self as unknown as DedicatedWorkerGlobalScope;

async function file(name: string) {
  const response = await fetch("/speech/" + name);
  if (!response.ok) throw new Error("Missing voice asset");
  return response;
}

async function prepare(language: LinguaLanguage) {
  const { parts, vocabulary } = await (await file(language + ".json")).json();
  const buffers = await Promise.all(parts.map(async (part: string) => (await file(part)).arrayBuffer()));
  const model = new Uint8Array(buffers.reduce((n, chunk) => n + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of buffers) {
    model.set(new Uint8Array(chunk), offset);
    offset += chunk.byteLength;
  }
  const voice = await loadVoice(language, model, vocabulary, ort, "wasm");
  if (language === "latin") return voice;

  // eSpeak supplies pronunciation only. Piper generates the waveform.
  const url = "/speech/espeak-ng.js";
  const engine: Engine = (await import(url)).default;
  const wasm = await (await file("espeak-ng.wasm")).arrayBuffer();
  return async (text: string, slow: boolean) => {
    const input = await phonemes(engine, language, speechInput(language, text), wasm);
    return voice(input, slow);
  };
}

// The page keeps a single worker and replaces it when the language changes.
let ready: ReturnType<typeof prepare> | undefined;
worker.onmessage = async ({
  data,
}: MessageEvent<{ language: LinguaLanguage; phrase: string; slow: boolean }>) => {
  try {
    ready ??= prepare(data.language);
    const voice = await ready;
    const result = await renderPhrase(data.phrase, data.slow, voice);
    worker.postMessage(result, [result.pcm.buffer]);
  } catch {
    worker.postMessage(null);
  }
};
