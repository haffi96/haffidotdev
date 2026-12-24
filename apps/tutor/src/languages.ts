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
  },
  chakobsa: {
    name: "Chakobsa",
    seal: "Ch",
    hint: "Fremen of Dune",
    tag: "art-x-chakobsa",
    voice: "Chakobsa · approximate",
    greeting: "Sa fadla!",
    meaning: "Hello!",
    introduction: "Greet a Fremen traveller and practise the language of the Dune films.",
    letters: "’ aa ii uu ch dh sh th q",
    conversation: "Meet a traveller",
    scenario: "I meet a traveller at a sietch. Teach me a Chakobsa greeting and ask how I am.",
    reading: "Give thanks",
    passage: "Thanking one person or several — Fadilii rush. Fadilii ruk.",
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
  },
};

export const collections = { Natural: natural, Fictional: fictional };
export const languages = { ...natural, ...fictional };
export type Language = keyof typeof languages;

export function collectionOf(language: Language) {
  return Object.hasOwn(fictional, language) ? "Fictional" : "Natural";
}

// Language-specific Lingua Neural models also available for Device playback.
const linguaVoices = ["norse", "farsi", "latin"] as const satisfies readonly Language[];
export type LinguaLanguage = (typeof linguaVoices)[number];
export function hasLinguaVoice(language: Language): language is LinguaLanguage {
  return linguaVoices.some((key) => key === language);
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
