import * as ort from "onnxruntime-web/wasm";
import "../playground/download.mjs";
import { greetingFile } from "../src/example-voices.ts";
import { wav } from "../voices/wav.mjs";
import { copyFile, readFile, writeFile, readdir, unlink } from "node:fs/promises";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { availableParallelism } from "node:os";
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
// Each worker loads its own copy of the models and uses about 1.5 GB.
const count = Math.min(4, availableParallelism());
await Promise.all(
  Array.from({ length: count }, async (_, index) => {
    const worker = fork("scripts/clips.mjs", [String(index), String(count)]);
    const [code, signal] = await once(worker, "exit");
    if (code !== 0) throw new Error(`Voice clip worker ${index} failed (${signal ?? code})`);
  }),
);
// Keep the current voice files available to a running dev server throughout a rebuild.
for (const name of stale) await unlink(out + name);
