// One worker's share of the prerecorded clips. scripts/voices.mjs starts several, because each
// inference runs on one thread. Usage: clips.mjs <worker index> <worker count>
import { englishAudio, exampleAudio, localAudio } from "../playground/local.mjs";
import { defaultVoices, exampleVoices, greetingFile, sampleFile } from "../src/example-voices.ts";
import { englishSample, englishSampleFile, kokoroSpeakers } from "../src/voices.ts";
import { languages } from "../src/languages.ts";
import { writeFile } from "node:fs/promises";

const out = "dist/speech/";
const clips = [];
for (const [language, { greeting }] of Object.entries(languages)) {
  const preferred = defaultVoices[language];
  for (const slow of [false, true]) {
    clips.push([
      greetingFile(language, preferred, slow),
      () => exampleAudio(language, greeting, preferred, slow),
    ]);
  }
}
for (const speaker of Object.keys(kokoroSpeakers)) {
  clips.push([englishSampleFile(speaker), () => englishAudio(englishSample, speaker)]);
}
// A shared phrase per language makes comparison fair and avoids a container cold start.
for (const [language, { passage }] of Object.entries(languages)) {
  const text = passage.split(" — ")[1];
  for (const [voice] of exampleVoices(language)) {
    const id = voice === "lingua" ? language : voice === "paola" ? "paola" : "kokoro";
    clips.push([sampleFile(language, voice), () => localAudio({ id, language, text, voice })]);
  }
}

const [index, count] = process.argv.slice(2).map(Number);
if (!(index >= 0 && index < count)) throw new Error("Usage: clips.mjs <worker index> <worker count>");
for (let i = index; i < clips.length; i += count) {
  const [file, generate] = clips[i];
  await writeFile(out + file, await generate());
}
