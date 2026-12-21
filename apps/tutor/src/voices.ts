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

export function replyParts(text: string) {
  const parts: ReplyPart[] = [];
  const chunks = text.split(/«([^«»\n]{1,300})»/gu);
  if (chunks[0]) parts.push({ phrase: chunks[0], example: false });
  for (let i = 1; i < chunks.length; i += 2) {
    const example: ReplyPart = { phrase: chunks[i]!, example: true };
    let after = chunks[i + 1]!;
    const reading = readingAfter(after);
    if (reading) {
      example.reading = reading[1]!.trim();
      after = after.slice(reading[0].length);
    }
    parts.push(example);
    if (after) parts.push({ phrase: after, example: false });
  }
  return parts;
}

// Offsets refer to the original displayed text, before trimming or chunking.
export function speechFrom(parts: ReplyPart[], index = 0, offset = 0) {
  return parts.slice(index).flatMap(({ phrase, example }, i) => {
    const text = phrase.slice(i === 0 ? offset : 0).trim();
    if (!/[\p{L}\p{N}]/u.test(text)) return [];
    return (example ? [text] : narrationChunks(text)).map((phrase) => ({
      phrase,
      example,
    }));
  });
}

export function portions(text: string) {
  return speechFrom(replyParts(text));
}
