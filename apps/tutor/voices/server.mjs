import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import * as ort from "onnxruntime-node";
import espeak from "espeak-ng";
import { defaultVoices, isExampleVoice } from "../src/example-voices.ts";
import { isLanguage } from "../src/languages.ts";
import { loadVoice, phonemes, renderPhrase } from "../src/neural.ts";
import { speechInput } from "../src/synthesis.ts";
import { englishAudio, espeakWasm, exampleAudio, localAudio, pronunciation, warmLocal } from "../playground/local.mjs";
import { wav } from "./wav.mjs";

const voices = new Map();

async function synthesize({ language, phrase, slow, voice: choice = defaultVoices[language] }) {
  if (
    !isLanguage(language) ||
    !isExampleVoice(language, choice) ||
    typeof phrase !== "string" ||
    phrase.length > 300 ||
    !/\p{L}/u.test(phrase) ||
    typeof slow !== "boolean"
  )
    throw new Error("Invalid phrase");
  if (choice !== "lingua") return { audio: await exampleAudio(language, phrase, choice, slow) };
  let voice = voices.get(language);
  if (!voice) {
    const model = await readFile(`models/${language}.onnx`);
    const vocab = JSON.parse(await readFile(`models/${language}.json`, "utf8"));
    voice = await loadVoice(language, model, vocab, ort, "cpu");
    voices.set(language, voice);
  }
  const wasm = language === "latin" ? undefined : await espeakWasm();
  const { pcm, starts } = await renderPhrase(phrase, slow, async (text, speed) => {
    const input =
      language === "latin" ? text : await phonemes(espeak, language, speechInput(language, text), wasm);
    return voice(input, speed);
  });
  return { audio: wav(pcm), starts };
}

// Bound CPU and peak memory to one synthesis at a time for this single-learner app.
let busy = false;
let warmed = false;
let warming = null;
createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") return res.writeHead(204).end();
  if (req.method === "POST" && req.url === "/warm") {
    res.writeHead(204).end();
    if (!warmed && !warming && !busy) {
      warming = warmLocal()
        .then(() => {
          warmed = true;
        })
        .catch(() => {})
        .finally(() => {
          warming = null;
        });
    }
    return;
  }
  if (req.method !== "POST" || !["/speak", "/audition", "/ipa"].includes(req.url)) return res.writeHead(404).end();
  // Wait for an in-flight warm-up instead of rejecting the first real speech request with 429.
  if (warming) await warming;
  if (busy) return res.writeHead(429).end();
  busy = true;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 4096) return res.writeHead(413).end();
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (req.url === "/speak" && data.speaker !== undefined) {
      const audio = await englishAudio(data.phrase, data.speaker);
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": audio.length });
      return res.end(audio);
    }
    if (!isLanguage(data.language)) throw Error("Invalid language");
    if (req.url === "/ipa") return res.end(await pronunciation(data.language, data.text));
    const { audio, starts } = req.url === "/audition" ? {audio: await localAudio(data)} : await synthesize(data);
    if (starts) res.setHeader("X-Word-Starts", JSON.stringify(starts));
    res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": audio.length }).end(audio);
  } catch {
    res.writeHead(422).end();
  } finally {
    busy = false;
  }
}).listen(8080, "0.0.0.0");
