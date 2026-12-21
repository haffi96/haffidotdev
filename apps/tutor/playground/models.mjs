import { kokoroStyles } from "../src/example-voices.ts";
export const directory = ".wrangler/playground/";
export const paola = "it_IT-paola-medium.onnx";
export const styles = Object.keys(kokoroStyles);
const files = ["model.onnx", "tokenizer.json", ...styles.map((v) => v + ".bin")];
export function localModels(existsSync = () => true) {
  return [
    { id: "basic", name: "eSpeak NG", voices: ["Scribe Basic"] },
    {
      id: "kokoro",
      name: "Kokoro 82M",
      voices: styles,
      installed: files.every((f) => existsSync(directory + f)),
    },
    {
      id: "paola",
      name: "Piper",
      voices: ["Paola"],
      installed: [paola, paola + ".json"].every((f) => existsSync(directory + f)),
    },
    ...["norse", "farsi", "latin"].map((language, i) => ({
      id: language,
      name: "Scribe Neural",
      language,
      voices: [["Búi", "Ganji", "Vox Classica"][i]],
      installed: [".onnx", ".json"].every((ext) => existsSync(".wrangler/voices/" + language + ext)),
    })),
  ];
}
