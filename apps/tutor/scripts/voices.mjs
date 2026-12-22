import * as ort from "onnxruntime-web/wasm";
import "../playground/download.mjs";
import { englishAudio, exampleAudio, localAudio } from "../playground/local.mjs";
import { defaultVoices, exampleVoices, greetingFile, sampleFile } from "../src/example-voices.ts";
import { englishSample, englishSampleFile, kokoroSpeakers } from "../src/voices.ts";
import { wav } from "../voices/wav.mjs";
import { copyFile, readFile, writeFile, readdir, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import espeak from "espeak-ng";
import { hasLinguaVoice, languages } from "../src/languages.ts";
import { speechInput } from "../src/synthesis.ts";
import { loadVoice, phonemes } from "../src/neural.ts";

ort.env.wasm.numThreads = 1;
const out = "dist/speech/";
const stale = new Set((await readdir(out)).filter((name) => /^model-.*\.bin$/.test(name)));
for (const file of ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]) {
  await copyFile("node_modules/onnxruntime-web/dist/" + file, out + file);
}

for (const [language, { greeting }] of Object.entries(languages)) {
  const preferred = defaultVoices[language];
  for (const slow of [false, true]) {
    const clip = await exampleAudio(language, greeting, preferred, slow);
    await writeFile(out + greetingFile(language, preferred, slow), clip);
  }
  if (!hasLinguaVoice(language)) continue;
  const base = ".wrangler/voices/" + language;
  const model = await readFile(base + ".onnx");
  const vocabulary = JSON.parse(await readFile(base + ".json", "utf8"));
  // Worker static assets have an individual file size limit. Cache parts by model revision.
  const revision = createHash("sha256").update(model).digest("hex").slice(0, 16);
  const parts = [];
  const size = 20 * 1024 * 1024;
  for (let offset = 0; offset < model.length; offset += size) {
    const file = `model-${revision}-${parts.length}.bin`;
    stale.delete(file);
    await writeFile(out + file, model.subarray(offset, offset + size));
    parts.push(file);
  }
  await writeFile(out + language + ".json", JSON.stringify({ parts, vocabulary }));
  const voice = await loadVoice(language, model, vocabulary, ort, "wasm");
  const input =
    language === "latin" ? greeting : await phonemes(espeak, language, speechInput(language, greeting));
  let normalLength = 0;
  for (const slow of [false, true]) {
    let { samples } = await voice(input, slow);
    // VITS samples durations, so verify the actual clips before publishing them.
    for (let i = 0; samples.length <= normalLength && i < 3; i++)
      samples = (await voice(input, slow)).samples;
    if (samples.length <= normalLength) throw new Error("Invalid greeting duration for " + language);
    if (!slow) normalLength = samples.length;
    console.log(language, input, slow ? "slow" : "normal", samples.length / 22050);
    await writeFile(out + greetingFile(language, "lingua", slow), wav(samples));
  }
}
for (const speaker of Object.keys(kokoroSpeakers)) {
  await writeFile(out + englishSampleFile(speaker), await englishAudio(englishSample, speaker));
}
// A shared phrase per language makes comparison fair and avoids a container cold start.
for (const [language, { passage }] of Object.entries(languages)) {
  const text = passage.split(" — ")[1];
  for (const [voice] of exampleVoices(language)) {
    const id = voice === "lingua" ? language : voice === "paola" ? "paola" : "kokoro";
    const clip = await localAudio({ id, language, text, voice });
    await writeFile(out + sampleFile(language, voice), clip);
  }
}
// Keep the current voice files available to a running dev server throughout a rebuild.
for (const name of stale) await unlink(out + name);
