import type { Language } from "./languages";

// Approximate normalized Old West Norse with the Icelandic phoneme inventory.
// Send phonemes directly so modern Icelandic spelling rules (e.g. ll → tl) don't apply.
// https://lrc.la.utexas.edu/eieol/norol/10
const phones: Record<string, string> = {
  a: "a",
  á: "a:",
  e: "e",
  é: "e:",
  i: "i",
  í: "i:",
  o: "o",
  ó: "o:",
  u: "u",
  ú: "u:",
  y: "y",
  ý: "y:",
  æ: "E:",
  ǫ: "O",
  ö: "O",
  ø: "W",
  œ: "W:",
  ei: "eI",
  au: "aU",
  ey: "Yy",
  b: "b",
  d: "d",
  ð: "D",
  f: "f",
  g: "g",
  h: "h",
  j: "j",
  k: "k",
  l: "l",
  m: "m",
  n: "n",
  p: "p",
  r: "r",
  s: "s",
  t: "t",
  v: "w",
  x: "ks",
  z: "ts",
  þ: "T",
};

function norseWord(word: string) {
  let stressed = false;
  let result = "";
  for (let i = 0; i < word.length; i++) {
    const pair = word.slice(i, i + 2);
    const letter = word[i]!;
    const vowel = "aáeéiíoóuúyýæǫöøœ".includes(letter);
    if (vowel && !stressed) {
      result += "'";
      stressed = true;
    }
    if (pair.length === 2 && phones[pair]) {
      result += phones[pair];
      i++;
    } else if (letter === "f" && i > 0 && !/[fkpstþ]/.test(word[i - 1]!) && word[i + 1] !== "f") {
      result += "v";
    } else if (
      letter === "g" &&
      i > 0 &&
      /[aáeéiíoóuúyýæǫöøœ]/.test(word[i - 1]!) &&
      word[i + 1] !== "g"
    ) {
      result += "Q";
    } else {
      result += phones[letter] ?? "";
    }
  }
  return result ? `[[${result}]]` : "";
}

export function speechInput(language: Language, text: string) {
  const clean = text
    .normalize("NFC")
    .replace(/[\[\]\x00-\x1f]/g, " ")
    .trim();
  return language === "norse" ? clean.toLowerCase().replace(/\p{L}+/gu, norseWord) : clean;
}

export type Engine = (options: {
  arguments: string[];
  wasmBinary?: ArrayBuffer;
}) => Promise<{ FS: { readFile(path: string): Uint8Array } }>;

export async function synthesize(
  engine: Engine,
  language: Language,
  text: string,
  slow: boolean,
  wasmBinary?: ArrayBuffer,
) {
  // Only the mapper above may insert eSpeak's phoneme delimiters.
  const words = speechInput(language, text);
  if (!/\p{L}/u.test(words) || text.trim().length > 300)
    throw new Error("Choose a word or short phrase of up to 300 characters.");
  const voice = { norse: "is", latin: "la", farsi: "fa" }[language];
  const instance = await engine({
    wasmBinary,
    arguments: ["-v", voice, "-s", slow ? "105" : "150", "-w", "phrase.wav", "--", words],
  });
  return instance.FS.readFile("phrase.wav");
}
