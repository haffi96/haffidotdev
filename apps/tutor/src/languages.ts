const natural = {
  norse: {
    seal: "Þ",
    hint: "Old West Norse and sagas",
    tag: "non",
    voice: "Old Norse · approximate",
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
    seal: "س",
    hint: "Modern Iranian Persian and poetry",
    tag: "fa",
    voice: "Persian",
    name: "Farsi",
    greeting: "سلام!",
    meaning: "Hello!",
    introduction:
      "Practise modern Iranian Persian or explore classical poetry. Write in Persian or Latin letters.",
    letters: "پ چ ژ گ ک ی",
    reading: "Explore a poem",
    passage: "Saʿdi, Golestān, chapter 1, story 10 — بنی آدم اعضایِ یکدیگرند",
    prompt:
      "Teach Persian (Farsi), starting with modern Iranian Persian. Explain spoken versus formal forms and switch to Classical Persian for historical texts. Give the Persian script and English meaning for new expressions. Accept romanized replies. For example, صبح بخیر is sobh bekhayr (good morning).",
  },
  latin: {
    seal: "Ā",
    hint: "Classical Latin and Roman prose",
    tag: "la",
    voice: "Classical Latin",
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

const fictional = {
  dothraki: {
    name: "Dothraki",
    seal: "Kh",
    hint: "Riders, greetings and travel",
    tag: "art-x-dothraki",
    voice: "Dothraki · approximate",
    greeting: "M’athchomaroon!",
    meaning: "Hello!",
    introduction:
      "Meet a rider on the open steppe. Learn a greeting, talk about your horse or wish someone a safe journey.",
    letters: "’ ch kh sh th zh q",
    conversation: "Meet a rider",
    scenario: "A rider approaches my camp. Teach me a Dothraki greeting and let me answer in character.",
    reading: "Say farewell",
    passage: "A rider’s farewell — Dothras chek!",
    prompt:
      "Teach David J. Peterson’s Dothraki in its standard romanization. Accept both straight and curly apostrophes. M'athchomaroon is a greeting, M'ath is informal. Dothras chek means ride well, a farewell. Hajas means be strong and can also serve as a farewell. Hrazef means horse, sajo one's own horse, and dothralat to ride. Treat th, kh, zh, sh and ch as digraphs.",
  },
  quenya: {
    name: "Elvish",
    seal: "Ë",
    hint: "Quenya, the High Elven language",
    tag: "qya",
    voice: "Quenya · approximate",
    greeting: "Aiya!",
    meaning: "Hail!",
    introduction:
      "Explore Quenya, the High Elven language. Greet a traveller or discover how to name the birds and stars.",
    letters: "á é í ó ú ë ä ö ñ",
    conversation: "Greet a traveller",
    scenario: "Teach me to greet a traveller in Quenya. Explain the greeting and let me try it.",
    reading: "Read Quenya",
    passage: "Quenya practice phrase — elda ar aiwë",
    prompt:
      "Teach Quenya in Latin letters. Keep Sindarin separate. Distinguish Tolkien’s documented forms from Neo-Quenya reconstructions and flag disputed interpretations. Aiya means hail, elda elf, ar and, aiwë bird, taurë forest, and elen star. In this exercise elda becomes eldar and aiwë becomes aiwi in the plural. Accept omitted diaereses, but distinguish long vowels marked by acute accents.",
  },
  klingon: {
    name: "Klingon",
    seal: "Q",
    hint: "Warrior etiquette and commands",
    tag: "tlh",
    voice: "Klingon · approximate",
    greeting: "nuqneH",
    meaning: "What do you want?",
    introduction:
      "A visitor arrives on the bridge. Learn when to use this greeting, give an order or practise Klingon word order.",
    letters: "tlh ch gh ng D H I q Q S '",
    conversation: "Meet a warrior",
    scenario:
      "A warrior approaches me on the bridge. Teach me when to say nuqneH and let me try the exchange in Klingon.",
    reading: "Give a command",
    passage: "Addressing one visitor, then several — yI'el! pe'el!",
    prompt:
      "Teach Marc Okrand’s Klingon. nuqneH is said to someone approaching you and literally asks what they want. yI'el invites one person in, pe'el several. HIja' means yes, ghobe' no, jIyaj I understand, maj good. Preserve case even at sentence boundaries. q and Q are different letters, the apostrophe is a consonant, and tlh is one consonant. Basic word order is object–verb–subject.",
  },
};

export const collections = { Natural: natural, Fictional: fictional };
export const languages = { ...natural, ...fictional };
export type Language = keyof typeof languages;

export function collectionOf(language: Language) {
  return Object.hasOwn(fictional, language) ? "Fictional" : "Natural";
}

// Model files exported by voices/export.py. Other languages use eSpeak directly.
const neuralVoices = ["norse", "farsi", "latin"] as const satisfies readonly Language[];
export type NeuralLanguage = (typeof neuralVoices)[number];
export function hasNeuralVoice(language: Language): language is NeuralLanguage {
  return neuralVoices.some((key) => key === language);
}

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
