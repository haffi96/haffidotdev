// The desktop server and Docker build share pinned weights outside the public asset tree.
import { mkdir, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { styles, directory, paola } from "./models.mjs";

const kokoro = "onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/";
const piper =
  "rhasspy/piper-voices/resolve/496a42ec36e99a5b544de784a102fbbb35b9967d/it/it_IT/paola/medium/";
await mkdir(directory, { recursive: true });
for (const file of [
  kokoro + "onnx/model.onnx",
  kokoro + "tokenizer.json",
  ...styles.map((voice) => kokoro + "voices/" + voice + ".bin"),
  piper + paola,
  piper + paola + ".json",
]) {
  const path = directory + basename(file);
  if (existsSync(path)) continue;
  console.log("Downloading", path);
  const response = await fetch("https://huggingface.co/" + file);
  if (!response.ok || !response.body) throw Error("Download failed " + response.status);
  await writeFile(path + ".part", response.body);
  await rename(path + ".part", path);
}
