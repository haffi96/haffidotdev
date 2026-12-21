import type { Language } from "./languages";

// Public lesson requests can only select models bundled in the speech image.
export const kokoroStyles = {
  am_onyx: "Onyx",
  af_heart: "Heart",
  am_fenrir: "Fenrir",
  bf_emma: "Emma",
  bm_george: "George",
  if_sara: "Sara",
} as const;

export type ExampleVoice = "scribe" | "paola" | keyof typeof kokoroStyles;

export const defaultVoices = {
  dothraki: "am_onyx",
  quenya: "paola",
  klingon: "am_fenrir",
  norse: "scribe",
  farsi: "scribe",
  latin: "scribe",
} as const satisfies Record<Language, ExampleVoice>;

export function isExampleVoice(language: Language, value: unknown): value is ExampleVoice {
  return value === "scribe"
    ? defaultVoices[language] === "scribe"
    : value === "paola" || (typeof value === "string" && Object.hasOwn(kokoroStyles, value));
}

const scribeNames: Partial<Record<Language, string>> = {
  norse: "Búi",
  farsi: "Ganji",
  latin: "Vox Classica",
};

export function exampleVoices(language: Language) {
  const preferred = defaultVoices[language];
  const choices: [string, { name: string; hint: string }][] = [];
  function add(id: string, name: string, hint: string) {
    if (id === preferred) choices.unshift([id, { name, hint: hint + " · Default" }]);
    else choices.push([id, { name, hint }]);
  }
  const scribe = scribeNames[language];
  if (scribe) add("scribe", scribe, "Scribe Neural");
  add("paola", "Paola", "Piper");
  for (const [id, name] of Object.entries(kokoroStyles)) add(id, name, "Kokoro 82M");
  return choices;
}

export function sampleFile(language: Language, id: string) {
  return "sample-" + language + "-" + id + ".wav";
}
