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

export type ReplyPart = { phrase: string; example: boolean; reading?: string };

// Older replies sometimes put the romanization in parentheses or on its own
// line. Be conservative with unlabelled text: it can be a translation instead.
function readingAfter(text: string) {
  const marked = text.match(/^\s*\[([^\[\]\n]{1,300})\]/u);
  if (marked) return marked;
  const labelled = text.match(
    /^\s*\(?(?:transliteration|romanization|pronunciation)\s*:\s*([^()\n]{1,300}?)(?:\)|(?=\n|$|\s+[—–=]))/iu,
  );
  if (labelled) return labelled;
  const old =
    text.match(/^\s*\(([^()\n]{1,300})\)/u) ??
    text.match(/^[ \t]*\n[ \t]*([^\n]{1,300}?)(?=\n|$|\s+[—–])/u);
  if (!old || /\bmeans\b|["“”]/iu.test(old[1]!)) return;
  if (
    /[āīūēōâîûšžčḵẖḥṣṭẓʿʾəˈ]/iu.test(old[1]!) ||
    /\b(?:[A-Z]{2,}-[a-z]+|[a-z]+-[A-Z]{2,})\b/u.test(old[1]!) ||
    (old[0].includes("(") && /^\s*(?:means\b|[—–=])/iu.test(text.slice(old[0].length)))
  )
    return old;
}

const initials: Record<string, string> = {
  ا: "aeiou",
  آ: "a",
  ب: "b",
  پ: "p",
  ت: "t",
  ث: "s",
  ج: "j",
  چ: "c",
  ح: "h",
  خ: "kx",
  د: "d",
  ذ: "z",
  ر: "r",
  ز: "z",
  ژ: "z",
  س: "s",
  ش: "s",
  ص: "s",
  ض: "z",
  ط: "t",
  ظ: "z",
  ع: "aeiouʿ’'",
  غ: "gq",
  ف: "f",
  ق: "gq",
  ک: "k",
  گ: "g",
  ل: "l",
  م: "m",
  ن: "n",
  و: "vwuo",
  ه: "h",
  ی: "yi",
  ي: "yi",
  ك: "k",
};

// Some replies combine an unaccented Persian reading and its English gloss.
// Separate only the reading and keep the gloss in the spoken explanation.
function persianGloss(phrase: string, text: string) {
  const pair = text.match(/^\s*\(([\p{Script=Latin}\p{M}ʿʾ’' -]{1,120}),\s*([^()\n]{1,200})\)/u);
  const dash = text.match(/^\s*[—–-]\s*([\p{Script=Latin}\p{M}ʿʾ’' -]{1,120}),\s*(?=["“])/u);
  const reading = (pair ?? dash)?.[1]?.trim();
  if (!reading || /\b(?:means|literally|formal|informal|singular|plural|English)\b/iu.test(reading))
    return;
  // A comma can also separate two English meanings. For these ambiguous
  // formats require a plausible first sound before removing anything.
  const first = reading.normalize("NFD").toLowerCase()[0]!;
  if (!initials[phrase[0]!]?.includes(first)) return;
  if (pair) return { reading, after: " (" + pair[2] + ")" + text.slice(pair[0].length) };
  if (dash) return { reading, after: " — " + text.slice(dash[0].length) };
}

export function replyParts(text: string, language?: string) {
  const parts: ReplyPart[] = [];
  // Keep a quoted stanza together, including its line breaks. In Farsi lessons,
  // unmarked Persian script should never go to the English narrator either.
  const chunks = text.split(
    language === "farsi"
      ? /(«[^«»]+»|\p{Script=Arabic}[\p{Script=Arabic}\p{M}\u200c\u200d،؛؟\s]*)/gu
      : /(«[^«»]+»)/gu,
  );
  if (chunks[0]) parts.push({ phrase: chunks[0], example: false });
  for (let i = 1; i < chunks.length; i += 2) {
    const raw = chunks[i]!;
    const quoted = raw.startsWith("«");
    const phrase = quoted ? raw.slice(1, -1).trim() : raw.trimEnd();
    const example: ReplyPart = { phrase, example: true };
    let after = (quoted ? "" : raw.slice(phrase.length)) + chunks[i + 1]!;
    const gloss = /\p{Script=Arabic}/u.test(phrase) && persianGloss(phrase, after);
    if (gloss) {
      example.reading = gloss.reading;
      after = gloss.after;
    } else {
      const reading = readingAfter(after);
      if (reading) {
        example.reading = reading[1]!.trim();
        after = after.slice(reading[0].length);
      }
    }
    parts.push(example);
    if (after) parts.push({ phrase: after, example: false });
  }
  return parts;
}

// Give each line its own pause and keep the pronunciation requests within
// the 300 UTF-16 code unit limit, including for long prose passages.
function exampleChunks(text: string) {
  return text
    .split(/\r?\n/u)
    .flatMap((line) => line.match(/.{1,300}(?=\s|$)|.{1,300}/g)?.map((chunk) => chunk.trim()) ?? []);
}

// Preserve source offsets for matching each clip to the words in the DOM.
// Seeking, repeated words and long passages all use the same ranges.
export function speechRanges(parts: ReplyPart[], index = 0, offset = 0) {
  return parts.slice(index).flatMap(({ phrase, example }, i) => {
    let cursor = i === 0 ? offset : 0;
    const text = phrase.slice(cursor).trim();
    return (example ? exampleChunks(text) : narrationChunks(text))
      .filter((chunk) => /[\p{L}\p{N}]/u.test(chunk))
      .map((chunk) => {
        const start = phrase.indexOf(chunk, cursor);
        cursor = start + chunk.length;
        return { phrase: chunk, example, part: index + i, start };
      });
  });
}

export function speechFrom(parts: ReplyPart[], index = 0, offset = 0) {
  return speechRanges(parts, index, offset).map(({ phrase, example }) => ({ phrase, example }));
}

export function portions(text: string, language?: string) {
  return speechFrom(replyParts(text, language));
}
