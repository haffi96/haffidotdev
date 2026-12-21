import { lessonId, type Language, type Message, type VoiceNote } from "./languages.ts";
import { noteDuration, validNote } from "./voice-note.ts";

type Scores = Partial<Record<"clear" | "endings" | "rushed" | "pauses" | "english", { noul: number }>>;
type SpokenTurn = { text: string; voice: VoiceNote; cues: string };
export const notePrefix = "[Lingua voice note] ";

export function voiceTurn(text: string): SpokenTurn | undefined {
  if (!text.startsWith(notePrefix)) return;
  try {
    const data = JSON.parse(text.slice(notePrefix.length));
    if (
      typeof data?.voice?.transcript === "string" &&
      typeof data.text === "string" &&
      typeof data.voice.id === "string" &&
      typeof data.cues === "string"
    )
      return data;
  } catch {}
}

export function userMessage(text: string): Message {
  const note = voiceTurn(text);
  return note ? { role: "user", text: note.text, voice: note.voice } : { role: "user", text };
}

export function modelInput(text: string) {
  const note = voiceTurn(text);
  if (!note) return text;
  return [
    "Voice message. " + note.cues,
    "Automatic transcript (may contain errors): " + note.voice.transcript,
    note.text && "Typed caption: " + note.text,
  ]
    .filter(Boolean)
    .join("\n");
}

export function audioCues(scores?: Scores) {
  const cues = [];
  if ((scores?.endings?.noul ?? 0) >= 0.9)
    cues.push("Word endings may be difficult to hear. Suggest a slow practice repetition.");
  else if ((scores?.clear?.noul ?? 0) >= 0.8) cues.push("Syllables sound clear.");
  if ((scores?.rushed?.noul ?? 0) >= 0.85)
    cues.push("Speech may be rushed with syllables running together.");
  if ((scores?.pauses?.noul ?? 0) >= 0.85) cues.push("There may be pauses within a phrase.");
  return cues.join(" ") || "No reliable acoustic observations.";
}

async function listen(ai: Ai, audio: string, name: string) {
  const question = (instructions: string) => ({ type: "noul", instructions });
  const result = await ai.run("@cf/cloudflare/clef-omni", {
    model: "clef-omni",
    state: "Listen to a student's voice message in a " + name + " lesson. Assess only what is audible.",
    audio: ["data:audio/wav;base64," + audio],
    questions: {
      clear: question("Are the words clearly articulated with distinct syllables?"),
      endings: question(
        "In otherwise clear audio, does the speaker repeatedly trail off or swallow the final syllables of words?",
      ),
      rushed: question("Is this speech very fast, with adjacent syllables running together?"),
      pauses: question("Does the speaker hesitate or pause noticeably mid-phrase?"),
      english: question("Is this English speech?"),
    },
  });
  return result.answers as Scores | undefined;
}

export function speechLanguage(language: Language) {
  return language === "farsi" ? "fa" : language === "latin" ? "la" : undefined;
}

export function retryLanguage(language: Language, detected?: string, confidence = 0, english = 0.5) {
  const target = speechLanguage(language);
  if (detected === target || !target) return;
  if (detected === "en" && (confidence >= 0.85 || english >= 0.5)) return;
  return english >= 0.8 ? "en" : target;
}

export function audioBase64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export function transcribeAudio(ai: Ai, audio: string, language?: string) {
  return ai.run("@cf/openai/whisper-large-v3-turbo", {
    audio,
    language,
    task: "transcribe",
    vad_filter: true,
  });
}

export async function processNote(ai: Ai, request: Request, language: Language, name: string) {
  const form = await request.formData().catch(() => null);
  // Older tabs send no ID. New tabs reuse a single ID for the lifetime of a recording.
  const id = form?.get("id") ?? crypto.randomUUID();
  if (typeof id !== "string" || !lessonId.test(id)) return;
  const file = form?.get("audio");
  const spoken = form?.get("spoken");
  const text = form?.get("caption");
  const target = speechLanguage(language);
  if (
    !(file instanceof File) ||
    typeof text !== "string" ||
    text.length > 2000 ||
    !spoken ||
    (spoken !== "auto" && spoken !== "en" && spoken !== target)
  )
    return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!validNote(bytes)) return;
  const audio = audioBase64(bytes);
  const transcribe = (language?: string) => transcribeAudio(ai, audio, language);
  const [first, scores] = await Promise.all([
    transcribe(spoken === "auto" ? undefined : spoken),
    listen(ai, audio, name).catch(() => undefined),
  ]);
  const info = first.transcription_info;
  const retry =
    spoken === "auto" &&
    retryLanguage(language, info?.language, info?.language_probability, scores?.english?.noul);
  const result = retry ? await transcribe(retry).catch(() => first) : first;
  const transcript = result.text?.trim() || first.text?.trim();
  if (!transcript || transcript.length > 3000) return;
  const note: SpokenTurn = {
    text: text.trim(),
    voice: { id, transcript, seconds: noteDuration(bytes.length) },
    cues: audioCues(scores),
  };
  return notePrefix + JSON.stringify(note);
}
