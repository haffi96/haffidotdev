// Spoken romanizations in CCE recording order, with approximate IPA based on
// https://dedalvs.com/work/dune-part-two/misc/common_chakobsa_expressions.pdf
// https://dedalvs.com/work/dune/misc/chakobsa_pronunciation.pdf
export const expressions = {
  "Sa fadla": "sa ˈfadla",
  "Saya lehiiz": "ˈsaja lɛˈhiːz",
  Chivrassha: "tʃivˈɾaʃʃa",
  "Shaidih chana": "ˈʃaidih ˈtʃana",
  "Fizib gaha": "ˈfizib ˈɡaha",
  "Qumih ifradh": "ˈqumih ˈifɾað",
  "Ru cheshah": "ɾu ˈtʃɛʃah",
  "Fadilii rush": "ˈfadiliː ˈɾuʃ",
  "Fadilii ruk": "ˈfadiliː ˈɾuk",
  "Hu nifrii": "hu ˈnifɾiː",
  Charra: "ˈtʃaɾɾa",
  Ats: "ˈats",
  "So ledii": "ˈso ˈlɛdiː",
  Shi: "ˈʃi",
  "Tuli che": "ˈtuli ˈtʃɛ",
  Cheshii: "tʃɛˈʃiː",
  Qobiin: "qoˈbiːn",
  Yoshla: "ˈjoʃla",
  "Sah ukrabii": "saˈhukɾabiː",
  Ogra: "ˈoɡɾa",
};

const known = new Map<string, string>();
for (const [phrase, ipa] of Object.entries(expressions)) {
  const words = ipa.split(" ");
  known.set(phrase.toLowerCase(), ipa);
  const spelling = phrase.toLowerCase().split(" ");
  if (words.length === spelling.length)
    spelling.forEach((word, i) => known.set(word, words[i]!));
}

const sounds: Record<string, string> = {
  aa: "aː", ii: "iː", uu: "uː", ch: "tʃ", dh: "ð", sh: "ʃ", th: "θ",
  e: "ɛ", g: "ɡ", j: "dʒ", r: "ɾ", y: "j", "'": "ʔ",
};

// Preserve glottal stops and doubled digraphs (ssh = sh + sh). Only the
// reference supplies stress. For new words use an approximate initial stress.
export function chakobsaIPA(text: string) {
  const clean = text.toLowerCase().replace(/[‘’ʼ]/g, "'").replace(/[^a-z']+/g, " ").trim();
  return known.get(clean) ?? clean.split(" ").map((word) => {
    const phones = word.replace(/([cdst])\1h/g, "$1h$1h")
      .replace(/aa|ii|uu|ch|dh|sh|th|[a-z']/g, (unit) => sounds[unit] ?? unit);
    return known.get(word) ?? (phones && "ˈ" + phones);
  }).join(" ");
}

// Basic playback has a smaller inventory. Approximate q with k.
const basic: Record<string, string> = {
  "ˈ": "'", "ː": ":", "ʃ": "S", "ʒ": "Z", "θ": "T", "ð": "D", "ʔ": "?",
  "ɛ": "E", "ɡ": "g", "ɾ": "r", q: "k",
};
export function chakobsaBasic(text: string) {
  return chakobsaIPA(text).replace(/\S+/gu, (word) =>
    "[[" + Array.from(word, (sound) => basic[sound] ?? sound).join("") + "]]");
}
