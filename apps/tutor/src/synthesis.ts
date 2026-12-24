import { chakobsaBasic } from "./chakobsa.ts";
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

// eSpeak folds Latin case, losing the q/Q distinction and splitting mixed-case words.
// Map the conventional spelling to the private-use letters in its piqd rules.
const klingonAlphabet = "a b ch D e gh H I j l m n ng o p q Q r S t tlh u v w y '".split(" ");
function klingonLetter(letter: string) {
  const index = klingonAlphabet.indexOf(letter);
  return index < 0 ? letter : String.fromCharCode(0xf8d0 + index);
}

// Approximate Dothraki with the Spanish voice's tapped and trilled r.
// Stress and digraphs follow https://dothraki.com/dl/dothraki101.pdf
const dothrakiPhones: Record<string, string> = {
  a: "a",
  e: "E",
  i: "i",
  o: "o",
  ch: "tS",
  j: "dZ",
  kh: "x",
  sh: "S",
  th: "T",
  zh: "Z",
  y: "j",
};
function dothrakiWord(word: string) {
  const units = word.match(/ch|kh|sh|th|zh|[a-z]/g) ?? [];
  const vowels = units.flatMap((unit, i) => (/^[aeio]$/.test(unit) ? [i] : []));
  const last = vowels.at(-1);
  let stress = vowels[0];
  if (last !== units.length - 1) stress = last;
  else if (last - (vowels.at(-2) ?? last) >= 3) stress = vowels.at(-2);
  const result = units.map((unit, i) => {
    if (unit === "r" && !(vowels.includes(i - 1) && vowels.includes(i + 1))) return "R";
    return (i === stress ? "'" : "") + (dothrakiPhones[unit] ?? unit);
  });
  return result.length ? `[[${result.join("")}]]` : "";
}

export function speechInput(language: Language, text: string) {
  const clean = text
    .normalize("NFC")
    .replace(/[\[\]\x00-\x1f]/g, " ")
    .trim();
  if (language === "chakobsa") return chakobsaBasic(clean);
  if (language === "klingon")
    return clean.replace(/[’‘ʼ]/g, "'").replace(/tlh|ch|gh|ng|[a-zA-Z']/g, klingonLetter);
  if (language === "dothraki")
    return clean.toLowerCase().replace(/[a-z]+(?:['’][a-z]+)*/g, dothrakiWord);
  return language === "norse" ? clean.toLowerCase().replace(/\p{L}+/gu, norseWord) : clean;
}

export type WasmSource = ArrayBuffer | WebAssembly.Module;

export type Engine = (options: {
  arguments: string[];
  wasmBinary?: ArrayBuffer;
  instantiateWasm?: (
    imports: WebAssembly.Imports,
    receive: (instance: WebAssembly.Instance, module?: WebAssembly.Module) => void,
  ) => Record<string, never>;
  preRun?: Array<(module: { FS: { writeFile(path: string, data: string): void } }) => void>;
}) => Promise<{ FS: { readFile(path: string): Uint8Array } }>;

export function wasmOptions(wasm?: WasmSource, onError?: (error: unknown) => void) {
  if (!wasm) return {};
  if (wasm instanceof WebAssembly.Module) {
    return {
      instantiateWasm(
        imports: WebAssembly.Imports,
        receive: (instance: WebAssembly.Instance, module?: WebAssembly.Module) => void,
      ) {
        WebAssembly.instantiate(wasm, imports).then(
          (instance) => receive(instance, wasm),
          (error) => onError?.(error),
        );
        return {} as Record<string, never>;
      },
    };
  }
  return { wasmBinary: wasm };
}

export const basicVoices = {
  norse: "is",
  latin: "la",
  farsi: "fa",
  dothraki: "es",
  quenya: "qya",
  klingon: "piqd",
  chakobsa: "es",
} as const;

export async function synthesize(
  engine: Engine,
  language: Language,
  text: string,
  slow: boolean,
  wasm?: WasmSource,
) {
  // Only the mapper above may insert eSpeak's phoneme delimiters.
  const words = speechInput(language, text);
  if (!/\p{L}/u.test(text) || !words || text.trim().length > 300)
    throw new Error("Choose a word or short phrase of up to 300 characters.");
  const voice = basicVoices[language];
  let fail!: (error: unknown) => void;
  const aborted = new Promise<never>((_, reject) => (fail = reject));
  const instance = await Promise.race([
    engine({
      ...wasmOptions(wasm, fail),
      arguments: ["-v", voice, "-s", slow ? "105" : "150", "-w", "phrase.wav", "--", words],
    }),
    aborted,
  ]);
  return instance.FS.readFile("phrase.wav");
}
