export const languages = {
  norse: {
    name: "Old Norse",
    greeting: "Heill!",
    meaning: "Hail!",
    introduction: "Try a greeting, ask about a word, or read a few lines of a saga with me.",
    letters: "á æ ð é í ó ǫ œ ú ý þ",
    reading: "Read a saga",
    passage: "Njáls saga, opening sentence — Mǫrðr hét maðr, er kallaðr var gígja.",
    prompt:
      "Teach normalized Old West Norse as used for Icelandic sagas. Explain forms such as heill, heil and heilt in context. Distinguish reconstructed pronunciation from modern Icelandic. In the opening of Njáls saga, hét is the past tense of heita (to be called).",
  },
  farsi: {
    name: "Farsi",
    greeting: "سلام!",
    meaning: "Hello!",
    introduction:
      "Write in Persian or Latin letters. We can start a conversation or explore a line of poetry.",
    letters: "پ چ ژ گ ک ی",
    reading: "Explore a poem",
    passage: "Saʿdi, Golestān, chapter 1, story 10 — بنی آدم اعضایِ یکدیگرند",
    prompt:
      "Teach Persian (Farsi), starting with modern Iranian Persian. Explain spoken versus formal forms and switch to Classical Persian for historical texts. Give the Persian script and English meaning for new expressions. Accept romanized replies. For example, صبح بخیر is sobh bekhayr (good morning).",
  },
  latin: {
    name: "Latin",
    greeting: "Salvē!",
    meaning: "Hello!",
    introduction:
      "Introduce yourself, untangle a sentence, or take a first look at Roman prose with me.",
    letters: "ā ē ī ō ū ȳ",
    reading: "Read Roman prose",
    passage: "Caesar, Gallic War 1.1 — Gallia est omnis divisa in partes tres.",
    prompt:
      "Teach Classical Latin with consistent macrons in beginner examples. Accept answers without macrons. Explain cases through the function of the word in its sentence.",
  },
};

export type Language = keyof typeof languages;
export type VoiceNote = { id: string; transcript: string; seconds: number };
export type Message = { role: "user" | "assistant"; text: string; voice?: VoiceNote };

export function isLanguage(value: string): value is Language {
  return Object.hasOwn(languages, value);
}

export interface LessonSummary {
  id: string;
  language: Language;
  title: string;
  updated: number;
}

export const lessonId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
