import { copyFile, mkdir, writeFile } from "node:fs/promises";
import espeak from "espeak-ng";
import { languages } from "../src/languages.ts";
import { synthesize } from "../src/synthesis.ts";

// The greetings work immediately, without waiting for the full multilingual engine.
await mkdir("dist/speech", { recursive: true });
await copyFile("voices/credits.txt", "dist/speech/credits.txt");
for (const file of ["espeak-ng.js", "espeak-ng.wasm"]) {
  await copyFile("node_modules/espeak-ng/dist/" + file, "dist/speech/" + file);
}
await copyFile("node_modules/espeak-ng/LICENSE", "dist/speech/LICENSE.txt");
for (const [language, { greeting }] of Object.entries(languages)) {
  for (const slow of [false, true]) {
    const audio = await synthesize(espeak, language, greeting, slow);
    await writeFile(`dist/speech/${language}${slow ? "-slow" : ""}.wav`, audio);
  }
}
