import { Agent, type Connection, type ConnectionContext } from "agents";
import { withVoice, WorkersAIFluxSTT, WorkersAITTS, type VoiceTurnContext } from "agents/voice";
import type { Env } from "./index";
import { defaultVoices, isExampleVoice } from "./example-voices";
import { isLanguage, languages } from "./languages";
import { CallInput, callTranscript } from "./call-listen";
import { spokenText } from "./call-audio";
import { endOfTurnMs, packClip, type CallCaption } from "./call-clip";
import {
  callPhrases, defaultSpeaker, englishSample, englishSampleFile,
  isKokoroSpeaker, isSpeaker, narrationChunks, type Speaker,
} from "./voices";

export function englishVoice(env: Env, speaker: Speaker) {
  if (!isKokoroSpeaker(speaker))
    return new WorkersAITTS(env.AI, { model: "@cf/deepgram/aura-2-en", speaker });

  // Share the two speech slots with lesson examples, including during live calls.
  return {
    async synthesize(phrase: string, signal?: AbortSignal) {
      if (phrase === englishSample) {
        const file = englishSampleFile(speaker);
        const sample = await env.ASSETS.fetch("https://assets.internal/speech/" + file, { signal });
        if (sample.ok) return sample.arrayBuffer();
      }
      const response = await env.SPEECH.getByName("tutor").fetch("https://speech.internal/speak", {
        method: "POST",
        body: JSON.stringify({ speaker, phrase }),
        signal,
      });
      if (!response.ok) throw new Error("English voice unavailable");
      return response.arrayBuffer();
    },
  };
}

const VoiceAgent = withVoice(Agent);
interface ClientState {
  key: string;
  lesson: string;
  session: string;
  speaker: Speaker;
  example: string;
  pace: string;
  input: CallInput;
  timer?: ReturnType<typeof setTimeout>;
}

const routeTag = /^\u0000([^\u0000]+)\u0000([\s\S]*)$/;

export class Call extends VoiceAgent<Env> {
  static override options = { sendIdentityOnConnect: false };
  private clients = new Map<string, ClientState>();

  private fallbackSpeaker(): Speaker {
    const speaker = this.name.split("-").at(-1);
    return isSpeaker(speaker) ? speaker : defaultSpeaker;
  }

  private fallbackExample(): string {
    const value = this.name.split("-").at(-2);
    return isExampleVoice(this.language, value) ? value : defaultVoices[this.language];
  }

  private fallbackPace(): string {
    return this.name.split("-").at(-3) ?? "";
  }

  private clientOptions(connectionId?: string) {
    const client = connectionId ? this.clients.get(connectionId) : undefined;
    return {
      speaker: client?.speaker ?? this.fallbackSpeaker(),
      example: client?.example ?? this.fallbackExample(),
      pace: client?.pace ?? this.fallbackPace(),
    };
  }

  private unpackRoute(raw: string) {
    const match = routeTag.exec(raw);
    return match ? { id: match[1], text: match[2]! } : { id: undefined, text: raw };
  }

  override createTranscriber(connection: Connection) {
    const flux = new WorkersAIFluxSTT(this.env.AI, {
      eotThreshold: 0.78,
      eotTimeoutMs: endOfTurnMs,
      keyterms: [languages[this.language].name],
    });
    return this.clients.get(connection.id)?.input.wrap(flux) ?? flux;
  }

  override async afterTranscribe(text: string, connection: Connection) {
    const client = this.clients.get(connection.id);
    const wav = client?.input.take();
    if (!client?.timer || !wav || !(await this.env.VOICE_LIMIT.limit({ key: client.key })).success)
      return text;
    return callTranscript(this.env.AI, this.language, wav, text);
  }

  private clip(pace: string, caption: CallCaption, audio: ArrayBuffer) {
    return pace === "normal" || pace === "slow" ? packClip(caption, audio) : audio;
  }

  override tts = {
    // The welcome uses speak(), which goes through the non-streaming path.
    synthesize: async (raw: string, signal?: AbortSignal) => {
      const { id, text } = this.unpackRoute(raw);
      const { speaker, pace } = this.clientOptions(id);
      const audio = await englishVoice(this.env, speaker).synthesize(text, signal);
      return audio && this.clip(pace, { phrase: text, example: false }, audio);
    },
    synthesizeStream: (raw: string, signal?: AbortSignal) => this.speakSentence(raw, signal),
  };

  private async *speakSentence(raw: string, signal?: AbortSignal) {
    const { id, text } = this.unpackRoute(raw);
    const { speaker, example: exampleVoice, pace } = this.clientOptions(id);
    for (const caption of callPhrases(text, this.language, speaker)) {
      if (signal?.aborted) return;
      const { phrase, example } = caption;
      if (example) {
        const response = await this.env.SPEECH.getByName("tutor")
          .fetch("https://speech.internal/speak", {
            method: "POST",
            body: JSON.stringify({
              language: this.language,
              phrase,
              slow: pace === "slow",
              voice: exampleVoice,
            }),
            signal,
          })
          .catch(() => null);
        const audio = response?.ok ? await response.arrayBuffer() : null;
        if (audio?.byteLength) {
          yield this.clip(pace, caption, audio);
          continue;
        }
      }
      // A failed example can be longer than one English clip.
      for (const part of example ? narrationChunks(phrase, speaker) : [phrase]) {
        if (signal?.aborted) return;
        const audio = await englishVoice(this.env, speaker).synthesize(part, signal);
        if (audio?.byteLength)
          yield this.clip(
            pace,
            example ? { ...caption, phrase: part, fallback: true } : caption,
            audio,
          );
      }
    }
  }

  override async beforeSynthesize(text: string, connection: Connection) {
    const key = this.clients.get(connection.id)?.key;
    if (!key || !(await this.env.VOICE_LIMIT.limit({ key })).success) {
      connection.close(4001, "Voice limit");
      return null;
    }
    return `\u0000${connection.id}\u0000${text}`;
  }

  private get language() {
    const value = this.name.split("-")[0]!;
    if (!isLanguage(value)) throw new Error("Invalid lesson");
    return value;
  }

  // OpenCode is the single source of lesson history, including turns from calls.
  override saveMessage() {}
  override getConversationHistory() {
    return [];
  }

  override onConnect(connection: Connection, context: ConnectionContext) {
    const headerSpeaker = context.request.headers.get("X-Lingua-Speaker");
    const headerExample = context.request.headers.get("X-Lingua-Example");
    const headerPace = context.request.headers.get("X-Lingua-Pace");
    this.clients.set(connection.id, {
      input: new CallInput(),
      session: context.request.headers.get("X-Lingua-Session")!,
      lesson: context.request.headers.get("X-Lingua-Lesson")!,
      key: context.request.headers.get("X-Lingua-IP")!,
      speaker: isSpeaker(headerSpeaker) ? headerSpeaker : this.fallbackSpeaker(),
      example: isExampleVoice(this.language, headerExample) ? headerExample : this.fallbackExample(),
      pace: headerPace ?? this.fallbackPace(),
    });
  }

  override beforeCallStart(connection: Connection) {
    const client = this.clients.get(connection.id);
    if (!client || client.timer) return false;
    client.timer = setTimeout(() => {
      this.forceEndCall(connection);
      connection.close(4000, "Time limit");
    }, 300000);
    return true;
  }

  override onCallStart(connection: Connection) {
    // Warm the speech container in the background while the prerecorded greeting plays.
    this.ctx.waitUntil(
      this.env.SPEECH.getByName("tutor")
        .fetch("https://speech.internal/warm", { method: "POST" })
        .then((res) => res.body?.cancel())
        .catch(() => {}),
    );
    const { speaker } = this.clientOptions(connection.id);
    return this.speak(
      connection,
      isKokoroSpeaker(speaker)
        ? englishSample
        : `Hi! Say a phrase or ask me anything about ${languages[this.language].name}.`,
    );
  }

  override onCallEnd(connection: Connection) {
    connection.close(1000, "Call ended");
  }

  override onClose(connection: Connection) {
    clearTimeout(this.clients.get(connection.id)?.timer);
    this.clients.delete(connection.id);
  }

  override async onTurn(text: string, { connection, signal }: VoiceTurnContext) {
    const client = this.clients.get(connection.id);
    if (
      !client?.timer ||
      text.length > 2000 ||
      !(await this.env.CHAT_LIMIT.limit({ key: client.key })).success
    ) {
      connection.close(4001, "Turn limit");
      return "";
    }
    if (signal.aborted) return "";
    const lesson = this.env.LESSONS.getByName(client.lesson);
    const id = crypto.randomUUID();
    signal.addEventListener("abort", () => this.ctx.waitUntil(lesson.interruptCall(id)), { once: true });
    const response = await lesson.fetch(
      "https://lesson.internal/call/" + id + "?session=" + client.session,
      {
        method: "POST",
        body: text,
      },
    );
    if (!response.ok || !response.body) return "Could you try that again?";
    return spokenText(response.body, signal);
  }
}
