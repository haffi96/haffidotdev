import type { Language } from "./languages";

// Public lesson requests can only select models bundled in the speech image.
export const kokoroStyles = {
  am_onyx: "Onyx",
  af_heart: "Heart",
  am_fenrir: "Fenrir",
  bf_emma: "Emma",
  bf_isabella: "Isabella",
  bm_fable: "Fable",
  bm_george: "George",
  if_sara: "Sara",
} as const;

export type ExampleVoice = "lingua" | "paola" | keyof typeof kokoroStyles;

export const defaultVoices = {
  dothraki: "paola",
  quenya: "paola",
  klingon: "paola",
  chakobsa: "paola",
  norse: "paola",
  farsi: "paola",
  latin: "paola",
} as const satisfies Record<Language, ExampleVoice>;

export function isExampleVoice(language: Language, value: unknown): value is ExampleVoice {
  return value === "lingua"
    ? Object.hasOwn(linguaNames, language)
    : value === "paola" || (typeof value === "string" && Object.hasOwn(kokoroStyles, value));
}

const linguaNames: Partial<Record<Language, string>> = {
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
  add("paola", "Paola", "Piper");
  for (const [id, name] of Object.entries(kokoroStyles)) add(id, name, "Kokoro 82M");
  const lingua = linguaNames[language];
  if (lingua) add("lingua", lingua, "Lingua Neural");
  return choices;
}

// Device playback keeps its own greeting even when the Cloud default changes.
export function greetingFile(language: Language, voice: ExampleVoice, slow: boolean) {
  const suffix = slow ? "-slow.wav" : ".wav";
  if (voice === defaultVoices[language]) return language + "-neural" + suffix;
  if (voice === "lingua" && linguaNames[language]) return language + "-lingua" + suffix;
}

export function sampleFile(language: Language, id: string) {
  return "sample-" + language + "-" + id + ".wav";
}
