import type { Transcriber } from "agents/voice";
import { collectionOf, type Language } from "./languages.ts";
import { audioBase64, retryLanguage, speechLanguage, transcribeAudio } from "./listen.ts";
import { sampleRate, wavHeader } from "./voice-note.ts";

const bytesPerSecond = sampleRate * 2;

// Flux still detects speech and interruptions. Retain a little audio before
// its speech-start event so the first syllable of a short phrase survives.
export class CallInput {
  private chunks: ArrayBuffer[] = [];
  private bytes = 0;
  private speaking = false;
  private overflow = false;

  wrap(provider: Transcriber): Transcriber {
    return {
      createSession: (options) => {
        const session = provider.createSession({
          ...options,
          onSpeechStart: (text) => {
            this.speaking = true;
            options?.onSpeechStart?.(text);
          },
        });
        return {
          feed: (chunk) => {
            this.push(chunk);
            session.feed(chunk);
          },
          waitUntilReady: async () => session.waitUntilReady?.(),
          close: () => {
            this.clear();
            session.close();
          },
        };
      },
    };
  }

  private push(chunk: ArrayBuffer) {
    if (this.overflow || !chunk.byteLength) return;
    this.chunks.push(chunk);
    this.bytes += chunk.byteLength;
    const limit = (this.speaking ? 25 : 3) * bytesPerSecond;
    while (this.bytes > limit || this.chunks.length > 500) {
      if (this.speaking) {
        // Never replace a long utterance with a partial transcript.
        this.clear();
        this.overflow = true;
        return;
      }
      this.bytes -= this.chunks.shift()!.byteLength;
    }
  }

  private clear() {
    this.chunks = [];
    this.bytes = 0;
    this.speaking = this.overflow = false;
  }

  take() {
    const { chunks, bytes } = this;
    this.clear();
    if (!bytes || bytes % 2) return;
    const wav = new Uint8Array(44 + bytes);
    wav.set(wavHeader(bytes / 2));
    let start = 44;
    for (const chunk of chunks) {
      wav.set(new Uint8Array(chunk), start);
      start += chunk.byteLength;
    }
    return wav;
  }
}

// Use chat's multilingual recognizer on the completed utterance. The
// streaming transcript remains available if the second pass is too slow.
export async function callTranscript(ai: Ai, language: Language, wav: Uint8Array, fallback: string) {
  // Fictional lessons use English microphone input; Flux already transcribed it.
  if (collectionOf(language) === "Fictional" && fallback.trim()) return fallback;
  const audio = audioBase64(wav);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), 2500);
  });
  const transcribe = (hint?: string) =>
    Promise.race([transcribeAudio(ai, audio, hint).catch(() => undefined), deadline]);
  // Isolated words are particularly hard to identify. Start the lesson
  // language pass alongside auto-detection to avoid two sequential waits.
  const target = speechLanguage(language);
  const short = fallback.trim().split(/\s+/).length <= 5;
  try {
    const detected = transcribe();
    const focused = target && short ? transcribe(target) : undefined;
    const first = await detected;
    const info = first?.transcription_info;
    const hint = retryLanguage(language, info?.language, info?.language_probability);
    const retry = hint ? await (focused ?? (first && transcribe(hint))) : undefined;
    for (const result of [retry, first]) {
      const text = result?.text?.trim();
      if (!text || text.length > 2000) continue;
      // A short Latin or fictional phrase can be decoded in an unrelated script.
      const letters = text.replace(/\P{L}/gu, "");
      if (
        letters &&
        (language === "farsi" ? /^[\p{Script=Latin}\p{Script=Arabic}]+$/u : /^\p{Script=Latin}+$/u).test(
          letters,
        )
      )
        return text;
    }
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
