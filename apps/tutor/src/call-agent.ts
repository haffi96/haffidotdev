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
export class Call extends VoiceAgent<Env> {
  static override options = { sendIdentityOnConnect: false };
  private clients = new Map<
    string,
    {
      key: string;
      lesson: string;
      session: string;
      input: CallInput;
      timer?: ReturnType<typeof setTimeout>;
    }
  >();
  // Each voice has its own agent name. Concurrent tabs can use different
  // speakers while reading and writing the same OpenCode lesson.
  private get speaker() {
    const speaker = this.name.split("-").at(-1);
    return isSpeaker(speaker) ? speaker : defaultSpeaker;
  }

  private get exampleVoice() {
    const value = this.name.split("-").at(-2);
    return isExampleVoice(this.language, value) ? value : defaultVoices[this.language];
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

  private get pace() {
    return this.name.split("-").at(-3);
  }

  private clip(caption: CallCaption, audio: ArrayBuffer) {
    return this.pace === "normal" || this.pace === "slow" ? packClip(caption, audio) : audio;
  }

  override tts = {
    // The welcome uses speak(), which goes through the non-streaming path.
    synthesize: async (text: string, signal?: AbortSignal) => {
      const audio = await englishVoice(this.env, this.speaker).synthesize(text, signal);
      return audio && this.clip({ phrase: text, example: false }, audio);
    },
    synthesizeStream: (text: string, signal?: AbortSignal) => this.speakSentence(text, signal),
  };

  private async *speakSentence(text: string, signal?: AbortSignal) {
    for (const caption of callPhrases(text, this.language, this.speaker)) {
      if (signal?.aborted) return;
      const { phrase, example } = caption;
      if (example) {
        const response = await this.env.SPEECH.getByName("tutor")
          .fetch("https://speech.internal/speak", {
            method: "POST",
            body: JSON.stringify({
              language: this.language,
              phrase,
              slow: this.pace === "slow",
              voice: this.exampleVoice,
            }),
            signal,
          })
          .catch(() => null);
        const audio = response?.ok ? await response.arrayBuffer() : null;
        if (audio?.byteLength) {
          yield this.clip(caption, audio);
          continue;
        }
      }
      // A failed example can be longer than one English clip.
      for (const part of example ? narrationChunks(phrase, this.speaker) : [phrase]) {
        if (signal?.aborted) return;
        const audio = await englishVoice(this.env, this.speaker).synthesize(part, signal);
        if (audio?.byteLength)
          yield this.clip(example ? { ...caption, phrase: part, fallback: true } : caption, audio);
      }
    }
  }

  override async beforeSynthesize(text: string, connection: Connection) {
    const key = this.clients.get(connection.id)?.key;
    if (!key || !(await this.env.VOICE_LIMIT.limit({ key })).success) {
      connection.close(4001, "Voice limit");
      return null;
    }
    return text;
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
    this.clients.set(connection.id, {
      input: new CallInput(),
      session: context.request.headers.get("X-Lingua-Session")!,
      lesson: context.request.headers.get("X-Lingua-Lesson")!,
      key: context.request.headers.get("X-Lingua-IP")!,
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
    return this.speak(
      connection,
      isKokoroSpeaker(this.speaker)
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
