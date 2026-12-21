export const speakers = {
  luna: { name: "Luna", hint: "American · Friendly and light" },
  orion: { name: "Orion", hint: "American · Relaxed and steady" },
  pandora: { name: "Pandora", hint: "British · Soft and melodic" },
  draco: { name: "Draco", hint: "British · Warm baritone" },
  thalia: { name: "Thalia", hint: "American · Bright and lively" },
  hyperion: { name: "Hyperion", hint: "Australian · Warm and gentle" },
};

export type Speaker = keyof typeof speakers;
export const defaultSpeaker: Speaker = "luna";

export function isSpeaker(value: unknown): value is Speaker {
  return typeof value === "string" && Object.hasOwn(speakers, value);
}

// Keep long explanations within the narration endpoint's limit without splitting words.
export function narrationChunks(text: string) {
  return (
    text
      .match(/[\s\S]{1,1000}(?:\s+|$)|[\s\S]{1,1000}/gu)
      ?.map((part) => part.trim())
      .filter(Boolean) ?? []
  );
}

export function portions(text: string) {
  return text
    .split(/«([^«»]{1,300})»/u)
    .map((value, index) => ({ phrase: value.trim(), example: index % 2 === 1 }))
    .filter(({ phrase }) => /\p{L}|\p{N}/u.test(phrase));
}
