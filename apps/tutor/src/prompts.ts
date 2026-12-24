import type { Language } from "./languages";

import type { expressions } from "./chakobsa";

// Keep the teaching notes server-side and check coverage against the pronunciation list.
const chakobsa: Record<keyof typeof expressions, string> = {
  "Sa fadla": "greet someone",
  "Saya lehiiz": "say goodbye",
  Chivrassha: "a short farewell",
  "Shaidih chana": "morning greeting",
  "Fizib gaha": "daytime greeting",
  "Qumih ifradh": "wish someone a good night",
  "Ru cheshah": "make a polite request (please)",
  "Fadilii rush": "thank one person",
  "Fadilii ruk": "thank several people",
  "Hu nifrii": "respond to thanks (you’re welcome)",
  Charra: "yes",
  Ats: "no",
  "So ledii": "say that you don’t know",
  Shi: "express uncertainty (maybe)",
  "Tuli che": "ask how someone is doing",
  Cheshii: "doing well or okay",
  Qobiin: "doing poorly",
  Yoshla: "ask for a repetition",
  "Sah ukrabii": "apologise or say excuse me",
  Ogra: "suggest leaving together (let’s go)",
};

// Kept out of languages.ts so server-only teaching prompts are not bundled into client JS.
export const prompts: Record<Language, string> = {
  norse:
    "Teach normalized Old West Norse as used for Icelandic sagas. Explain forms such as heill, heil and heilt in context. Distinguish reconstructed pronunciation from modern Icelandic. In the opening of Njáls saga, hét is the past tense of heita (to be called).",
  farsi:
    "Teach Persian (Farsi), starting with modern Iranian Persian. Explain spoken versus formal forms and switch to Classical Persian for historical texts. Give the Persian script and English meaning for new expressions. Accept romanized replies. For example, صبح بخیر is sobh bekhayr (good morning).",
  latin:
    "Teach Classical Latin with consistent macrons in beginner examples. Accept answers without macrons. Explain cases through the function of the word in its sentence.",
  dothraki:
    "Teach David J. Peterson’s Dothraki in its standard romanization. Accept both straight and curly apostrophes. M'athchomaroon is a greeting, M'ath is informal. Dothras chek means ride well, a farewell. Hajas means be strong and can also serve as a farewell. Hrazef means horse, sajo one's own horse, and dothralat to ride. Treat th, kh, zh, sh and ch as digraphs.",
  quenya:
    "Teach Quenya in Latin letters. Keep Sindarin separate. Distinguish Tolkien’s documented forms from Neo-Quenya reconstructions and flag disputed interpretations. Aiya means hail, elda elf, ar and, aiwë bird, taurë forest, and elen star. In this exercise elda becomes eldar and aiwë becomes aiwi in the plural. Accept omitted diaereses, but distinguish long vowels marked by acute accents.",
  chakobsa:
    "Teach the Fremen language of the Dune films in spoken romanization. Use only these whole expressions from Peterson and Sams for answers, examples and quizzes. If a translation is missing, say so and offer a related expression. Keep book terms and fan reconstructions separate. Preserve doubled vowels and consonants. The apostrophe is a glottal stop, q is made farther back than k, and r is tapped. " +
    Object.entries(chakobsa).map(([phrase, use]) => phrase + " — " + use).join(". "),
  klingon:
    "Teach Marc Okrand’s Klingon. nuqneH is said to someone approaching you and literally asks what they want. yI'el invites one person in, pe'el several. HIja' means yes, ghobe' no, jIyaj I understand, maj good. Preserve case even at sentence boundaries. q and Q are different letters, the apostrophe is a consonant, and tlh is one consonant. Basic word order is object–verb–subject.",
};
