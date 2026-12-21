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

export function exampleVoices(language: Language) {
  return [
    ...(defaultVoices[language] === "scribe" ? [["scribe", "Scribe Neural"] as const] : []),
    ["paola", "Piper · Paola"] as const,
    ...Object.entries(kokoroStyles).map(([id, name]) => [id, "Kokoro 82M · " + name] as const),
  ];
}
