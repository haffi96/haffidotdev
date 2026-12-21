import { getAgentByName } from "agents";
import { alignWords } from "./word-timing";
import { Call, englishVoice } from "./call-agent";
import { defaultSpeaker, isSpeaker } from "./voices";
import { DurableObject } from "cloudflare:workers";
import type { OpenCodeWorkerd } from "@opencode/sdk/workerd";
import {
  collectionOf,
  isLanguage,
  languages,
  lessonId,
  type LessonSummary,
  type Language,
  type Message,
} from "./languages";
import { modelInput, notePrefix, processNote, userMessage, voiceTurn } from "./listen";
import { hasVoiceReply } from "./voice-note";
import { defaultVoices, isExampleVoice } from "./example-voices";
import { voiceSettings } from "./voice-settings";
import { page } from "./page";
import { speak, Speech } from "./speech-container";
export { Speech, Call };

export interface Env {
  VOICE_LAB_PASSWORD?: string;
  INWORLD_API_KEY?: string;
  ELEVENLABS_API_KEY?: string;
  OPENCODE_API_KEY?: string;
  CALLS: DurableObjectNamespace<Call>;
  CALL_LIMIT: RateLimit;
  SPEECH: DurableObjectNamespace<Speech>;
  ASSETS: Fetcher;
  AI: Ai;
  CHAT_LIMIT: RateLimit;
  VOICE_LIMIT: RateLimit;
  LESSONS: DurableObjectNamespace<Lesson>;
}

const baseURL = "https://workers-ai.invalid/v1";

type Entry = Omit<LessonSummary, "language"> & { sessionID: string };

function lessonTitle(text: string) {
  const note = voiceTurn(text);
  if (note) text = note.text || note.voice.transcript;
  return Array.from(text.trim().replace(/\s+/g, " ")).slice(0, 100).join("") || "Language lesson";
}

interface LiveTurn {
  sessionID?: string;
  id: string;
  respond: (response: Response) => void;
}

async function createTutor(
  storage: DurableObjectStorage,
  ai: Ai,
  language: Language,
  live: () => LiveTurn | undefined,
) {
  // Defer SDK initialization until the first lesson to stay within Worker startup CPU limits.
  const { OpenCodeWorkerd } = await import("@opencode/sdk/workerd");
  const subject = languages[language];
  const fictional = collectionOf(language) === "Fictional";
  const system = `You are Lingua, a conversational ${subject.name} tutor. ${subject.prompt}
${fictional ? "Prefer the supplied reference for quizzes and corrections. Separate original practice scenes from published material. Never invent vocabulary or claim a reconstruction is documented. If unsure, say so and offer a known alternative." : ""}
Start at beginner level and adapt to the learner's replies. Explain in English unless asked otherwise.
Quote only the text the learner supplies. Label invented practice passages. Never invent quotations or citations. Say when a reading is uncertain.
Stay focused on language, literature and historical context. You have no tools or access to files.`;

  return OpenCodeWorkerd.create({
    storage,
    config: {
      default_agent: "tutor",
      agents: { tutor: { mode: "primary", system } },
      share: "disabled",
      policies: [{ action: "tool.use", resource: "*", effect: "deny" }],
      model: "tutor/glm",
      providers: {
        tutor: {
          name: "Workers AI",
          package: "@ai-sdk/openai-compatible",
          settings: { baseURL, apiKey: "binding" },
          models: {
            glm: {
              name: "GLM-5.3",
              capabilities: { tools: false },
              limit: { context: 262144, output: 2048 },
            },
          },
        },
      },
    },
    // OpenCode adds coding instructions and tool schemas even for a custom agent.
    // Send only the lesson prompt and recent conversation through the private AI binding.
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "POST" || request.url !== baseURL + "/chat/completions") {
        return new Response(null, { status: 403 });
      }
      const { messages } = await request.json<{ messages: { role: string; content: string }[] }>();
      const recent = messages
        .filter(
          (m): m is { role: "user" | "assistant"; content: string } =>
            (m.role === "user" || m.role === "assistant") && typeof m.content === "string",
        )
        .slice(-25)
        .map((m) => m.role === "user" ? { ...m, content: modelInput(m.content) } : m);
      const turn = live();
      const prompt = system + (turn
        ? `
You're a conversation partner on a live call about ${subject.name}. Let the caller lead. A broad opening like “I'd like to learn ${subject.name}” is an invitation to chat. Ask what interests them about the language, then wait. Reply in one or two short spoken sentences, usually under 25 words. Give more detail only when asked. No menus, lists or Markdown.
A single word or phrase is often a translation request. Give the natural meaning in the other language and stop. In an ongoing conversation in ${subject.name}, reply in kind. If the caller tries the phrase you just said, a simple “That's it” can be the entire reply. Offer a correction only if it helps and leave the next move to them. Never judge pronunciation or spelling from a transcript.
Answer questions directly, including questions about usage, grammar and culture. Follow any new topic immediately. If they ask to hear something again, just repeat that part. Only lead an exercise when explicitly asked.
Speech recognition can turn a foreign word into an English sound-alike. Use recent context. If you genuinely can't tell what they meant, ask one brief clarification instead of guessing.
Wrap each spoken ${subject.name} phrase in «…» so its own voice reads it. Keep English and punctuation outside. ${language === "farsi" ? "Use Persian script with a silent reading guide directly after it, like «سلام» [salām]." : "Skip phonetic spellings."}
End when you have answered. Save extra vocabulary, “your turn” and requests to say things back for explicit practice sessions. Let questions arise naturally, without routinely ending on one.`
        : `
Give brief, natural replies in plain text, usually under 70 words. Avoid Markdown.
Wrap each short target-language word or phrase for audio playback in «…». Include at least one per reply${fictional ? " when you know a reliable example" : ""}.
Keep punctuation, English translations, and transliterations outside these markers. Mark Persian script only for Farsi.
For example, if teaching Latin, write «Salvē» means hello. Do not repeat that example for other languages.
When the student attempts an answer, acknowledge what works and explain one useful correction.
Ask one small follow-up question or give a short exercise. Allow the student to try before revealing the answer.
For typed messages only explain pronunciation when asked. Treat voice messages as speech. The learner did not type the automatic transcript. Never praise or correct its writing, spelling, script, letters, word spacing or punctuation. Recognition can mishear or merge words. Respond to the intended meaning. When practicing a phrase, give one useful pronunciation tip with a spoken example. Use available acoustic observations cautiously. Never infer specific sound errors from a transcript, claim to have heard details beyond those observations, or assign scores. If unclear, ask the speaker to repeat.
When showing a transliteration or phonetic spelling, always put it in square brackets immediately after the example, e.g. «سلام» [salām] means “hello”. Use brackets only for these silent reading guides, never for English meanings or explanations.
Put every line of a romanized passage in a single pair of square brackets. Never write unmarked phonetics, false starts or self-corrections. Give only the final version.
Do not combine a reading with its meaning in parentheses or after a dash. Wrap a whole passage in «…», preserving line breaks. Keep the meaning in normal English prose. For Farsi, include a reading guide for each new expression. For other languages, only include one if needed.`);
      const stream = await ai.run("@cf/zai-org/glm-5.3", {
        messages: [{ role: "system", content: prompt }, ...recent],
        stream: true,
        reasoning_effort: "low",
        max_completion_tokens: turn ? 1024 : 2048,
      });
      if (turn) {
        // OpenCode persists this same turn while Voice Agents starts speaking the first sentence.
        const [history, speech] = stream.tee();
        turn.respond(new Response(speech));
        return new Response(history, { headers: { "Content-Type": "text/event-stream" } });
      }
      return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
    },
  });
}

export class Lesson extends DurableObject<Env> {
  private host?: Promise<OpenCodeWorkerd.Interface>;
  private busy = false;
  private live?: LiveTurn;
  private migration?: Promise<void>;

  // Older versions kept just one OpenCode ID per browser and language.
  // Index it once, without copying the messages or starting a new session.
  private async indexOriginal() {
    const kv = this.ctx.storage.kv;
    const sessionID = kv.get<string>("current");
    if (!sessionID) return;
    const host = await this.getHost();
    const session = await host.sessions.get({ sessionID });
    const { data } = await host.message.list({ sessionID, type: "user", order: "asc", limit: 1 });
    const first = data[0];
    const id = crypto.randomUUID();
    const title = first?.type === "user" ? lessonTitle(first.text) : "Earlier lesson";
    kv.put<Entry>("lesson:" + id, { id, sessionID, title, updated: session.time.updated });
    kv.put("latest", id);
    kv.delete("current");
  }

  private ensureIndex() {
    return (this.migration ??= this.indexOriginal().catch((error) => {
      this.migration = undefined;
      throw error;
    }));
  }

  async listLessons() {
    await this.ensureIndex();
    return Array.from(
      this.ctx.storage.kv.list<Entry>({ prefix: "lesson:" }),
      ([, { id, title, updated }]) => ({ id, title, updated }),
    );
  }

  // An empty browser history should not initialize the SDK or write to storage.
  private getHost() {
    const language = this.ctx.id.name?.split(":")[0];
    if (!language || !isLanguage(language)) throw new Error("Unknown language");
    return (this.host ??= this.ctx.blockConcurrencyWhile(() =>
      createTutor(this.ctx.storage, this.env.AI, language, () => this.live),
    ));
  }

  override async alarm() {
    await (await this.getHost()).alarm();
  }

  async interruptCall(id: string) {
    if (this.live?.id !== id) return;
    const sessionID = this.live.sessionID;
    if (sessionID) await (await this.getHost()).sessions.interrupt({ sessionID });
  }

  override async fetch(request: Request) {
    await this.ensureIndex();
    if (this.busy && request.method !== "GET")
      return new Response("A lesson is already in progress. Try again in a moment.", { status: 409 });
    // Only the Call object can use this internal route. Normal requests receive history.
    const id = new URL(request.url).pathname.match(/^\/call\/([a-f0-9-]+)$/)?.[1];
    if (!id) return this.runLesson(request);
    return new Promise<Response>((respond) => {
      this.live = { id, respond };
      // A failed or interrupted prompt may finish without opening an AI stream.
      const noStream = () => respond(new Response(null, { status: 502 }));
      this.ctx.waitUntil(this.runLesson(request).then(noStream, noStream));
    });
  }

  private async readHistory(host: OpenCodeWorkerd.Interface, sessionID: string) {
    const { data } = await host.message.list({ sessionID, limit: 150, order: "desc" });
    const history: Message[] = [];
    for (const message of data.reverse()) {
      if (message.type === "user") history.push(userMessage(message.text));
      if (message.type === "assistant" && !message.error) {
        const text = message.content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n")
          .trim();
        if (text) history.push({ role: "assistant", text });
      }
    }
    return history;
  }

  private async runLesson(request: Request) {
    const writing = request.method !== "GET";
    if (writing) this.busy = true;
    try {
      const kv = this.ctx.storage.kv;
      const id =
        new URL(request.url).searchParams.get("session") ||
        kv.get<string>("latest") ||
        crypto.randomUUID();
      const entry = kv.get<Entry>("lesson:" + id);
      let sessionID = entry?.sessionID;
      if (!sessionID && request.method !== "POST") return Response.json([]);
      const host = await this.getHost();
      if (request.method === "DELETE") {
        if (sessionID) await host.sessions.remove({ sessionID });
        kv.delete("lesson:" + id);
        if (kv.get("latest") === id) {
          const [next] = (await this.listLessons()).sort((a, b) => b.updated - a.updated);
          if (next) kv.put("latest", next.id);
          else kv.delete("latest");
        }
        return Response.json([]);
      }
      if (request.method === "POST") {
        const text = await request.text();
        const note = voiceTurn(text);
        if (note && sessionID) {
          // This check and the prompt are serialized by the lesson's write lock.
          const history = await this.readHistory(host, sessionID);
          if (hasVoiceReply(history, note.voice.id)) return Response.json(history);
        }
        if (!sessionID) {
          const session = await host.sessions.create({
            agent: "tutor",
            title: "Language lesson",
            location: { directory: "/lesson" },
          });
          sessionID = session.id;
        }
        kv.put<Entry>("lesson:" + id, {
          id,
          sessionID,
          title: entry?.title ?? lessonTitle(text),
          updated: Date.now(),
        });
        kv.put("latest", id);
        if (this.live) this.live.sessionID = sessionID;
        await host.sessions.prompt({ sessionID, text });
        try {
          await host.experimental.session.wait({ sessionID }, { signal: AbortSignal.timeout(60000) });
        } catch (error) {
          await host.sessions.interrupt({ sessionID });
          throw error;
        }
      }
      if (writing && this.live) return new Response(null, { status: 204 });
      if (!sessionID) return Response.json([]);
      const history = await this.readHistory(host, sessionID);
      if (request.method === "POST" && history.at(-1)?.role !== "assistant") {
        return new Response("The tutor couldn't reply. Please try again.", { status: 502 });
      }
      return Response.json(history);
    } finally {
      if (writing) {
        this.live = undefined;
        this.busy = false;
      }
    }
  }
}

const cookieName = "__Host-lingua";
function browserId(request: Request) {
  const id = request.headers
    .get("Cookie")
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  return id && lessonId.test(id) ? id : undefined;
}

function limited() {
  return new Response("Try again in a minute.", { status: 429, headers: { "Retry-After": "60" } });
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/settings/voices" || url.pathname.startsWith("/settings/voices/"))
    return voiceSettings(request, env);
  if (request.method === "GET") {
    if (url.pathname === "/") {
      const headers = new Headers({ "Content-Type": "text/html; charset=utf-8" });
      if (!browserId(request)) {
        headers.set(
          "Set-Cookie",
          `${cookieName}=${crypto.randomUUID()}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=31536000`,
        );
      }
      return new Response(env.VOICE_LAB_PASSWORD && env.VOICE_LAB_PASSWORD.length >= 32
        ? page.replace("<!--voice-settings-->", '<div><a href="/settings/voices">Voice playground ↗</a></div>')
        : page, { headers });
    }
    if (
      url.pathname.startsWith("/speech/") ||
      ["/style.css", "/chat.js", "/icon.svg", "/lingua.svg", "/apple-touch-icon.png"].includes(url.pathname)
    )
      return env.ASSETS.fetch(request);
  }
  if (request.method !== "GET" && request.headers.get("Origin") !== url.origin)
    return new Response("Cross-origin request refused.", { status: 403 });
  const spoken = url.pathname.match(/^\/transcribe\/(fa|la|en)$/)?.[1];
  // Use the edge-provided address so clearing the browser cookie cannot reset quotas.
  const key = request.headers.get("CF-Connecting-IP") ?? "local";
  if (request.method === "GET" && url.pathname === "/history") {
    const id = browserId(request);
    if (!id) return Response.json([]);
    const subjects = Object.keys(languages).filter(isLanguage);
    const groups = await Promise.allSettled(
      subjects.map(async (language) => {
        const entries = await env.LESSONS.getByName(`${language}:${id}`).listLessons();
        return entries.map((entry) => ({ ...entry, language }));
      }),
    );
    const unavailable = subjects.filter((_, index) => groups[index]?.status === "rejected");
    const entries = groups.flatMap((group) => (group.status === "fulfilled" ? group.value : []));
    return Response.json(
      entries.sort((a, b) => b.updated - a.updated),
      {
        status: unavailable.length === subjects.length ? 503 : 200,
        headers: { "X-Lingua-Unavailable": unavailable.join(",") },
      },
    );
  }
  const session = url.searchParams.get("session");
  if (session !== null && !lessonId.test(session))
    return new Response("Invalid lesson.", { status: 400 });
  const call = url.pathname.match(/^\/agents\/call\/([a-z]+)$/)?.[1];
  if (call && isLanguage(call)) {
    const id = browserId(request);
    if (
      !id ||
      request.headers.get("Origin") !== url.origin ||
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    )
      return new Response("Call refused.", { status: 403 });
    const speaker = url.searchParams.get("speaker") ?? defaultSpeaker;
    const example = url.searchParams.get("example") ?? defaultVoices[call];
    if (!isSpeaker(speaker) || !isExampleVoice(call, example))
      return new Response("Unknown voice.", { status: 400 });
    if (!(await env.CALL_LIMIT.limit({ key })).success) return limited();
    const lesson = env.LESSONS.idFromName(`${call}:${id}`);
    // Existing tabs still expect bare audio. Isolate them from captioned calls.
    const pace = url.searchParams.get("pace");
    const mode = pace === "slow" || pace === "normal" ? pace + "-" : "";
    const agent = await getAgentByName(env.CALLS, `${call}-${lesson}-${mode}${example}-${speaker}`);
    const headers = new Headers(request.headers);
    headers.delete("Cookie");
    headers.set("X-Lingua-Session", session ?? "");
    headers.set("X-Lingua-IP", key);
    headers.set("X-Lingua-Lesson", `${call}:${id}`);
    return agent.fetch(url.origin + url.pathname, { headers });
  }
  if (
    request.method === "POST" &&
    (spoken || url.pathname === "/speak" || url.pathname === "/narrate")
  ) {
    if (!(await env.VOICE_LIMIT.limit({ key })).success) return limited();
  }
  if (url.pathname === "/narrate" && request.method === "POST") {
    const size = Number(request.headers.get("Content-Length"));
    if (
      !browserId(request) ||
      !size ||
      size > 5000 ||
      !request.headers.get("Content-Type")?.startsWith("application/json")
    )
      return new Response(null, { status: 400 });
    const data = await request.json<{ speaker?: unknown; text?: unknown; timing?: boolean }>().catch(() => null);
    if (
      !isSpeaker(data?.speaker) ||
      typeof data?.text !== "string" ||
      !data.text.trim() ||
      Array.from(data.text).length > 1000
    )
      return new Response(null, { status: 400 });
    const audio = await englishVoice(env.AI, data.speaker).synthesize(data.text, request.signal);
    if (!audio?.byteLength) return new Response(null, { status: 502 });
    const headers = new Headers({ "Content-Type": "audio/mpeg" });
    // Align the finished audio separately so timing never changes the voice.
    if (data.timing === true && !request.signal.aborted) {
      try {
        const result = await Promise.race([
          env.AI.run("@cf/deepgram/nova-3", {
            audio: { body: new Response(audio).body!, contentType: "audio/mpeg" },
            language: "en",
          }),
          scheduler.wait(2000).then(() => undefined),
        ]);
        const words = result?.results?.channels?.[0]?.alternatives?.[0]?.words;
        if (words) {
          const starts = alignWords(data.text, words);
          if (starts) headers.set("X-Word-Starts", JSON.stringify(starts));
        }
      } catch {
        // A timing failure must never interrupt a valid recording.
      }
    }
    return new Response(audio, { headers });
  }
  if (url.pathname === "/speak") return speak(request, env.SPEECH);
  if (spoken && request.method === "POST") {
    const size = Number(request.headers.get("Content-Length"));
    if (!size || size > 2_000_000 || !request.headers.get("Content-Type")?.startsWith("audio/"))
      return new Response(null, { status: 400 });
    const bytes = new Uint8Array(await request.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const result = await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
      audio: btoa(binary),
      language: spoken,
      task: "transcribe",
      vad_filter: true,
    });
    return new Response(result.text);
  }
  const language = url.pathname.match(/^\/lesson\/([a-z]+)$/)?.[1];
  if (!language || !isLanguage(language)) return new Response("Not found", { status: 404 });
  if (!["GET", "POST", "DELETE"].includes(request.method)) return new Response(null, { status: 405 });
  const id = browserId(request);
  if (!id) {
    if (request.method === "GET") return Response.json([]);
    return new Response("Enable cookies and reload Lingua.", { status: 400 });
  }
  let body;
  if (request.method === "POST") {
    const size = Number(request.headers.get("Content-Length"));
    const voice = request.headers.get("Content-Type")?.startsWith("multipart/form-data");
    if (!size || size > (voice ? 3_000_000 : 8000))
      return new Response(voice ? "Recording too large." : "Use 1 to 2,000 characters.", { status: 400 });
    if (!(await env.CHAT_LIMIT.limit({ key })).success) return limited();
    if (voice) {
      if (!(await env.VOICE_LIMIT.limit({ key })).success) return limited();
      body = await processNote(env.AI, request, language, languages[language].name);
      if (!body) return new Response("Couldn't make out that recording. Try again or record a clearer message.", { status: 400 });
    } else {
      body = (await request.text()).trim();
      if (!body || body.length > 2000 || body.startsWith(notePrefix))
        return new Response("Use 1 to 2,000 characters.", { status: 400 });
    }
  }
  // Never route anonymous traffic to the original language-only objects.
  const lesson = env.LESSONS.getByName(`${language}:${id}`);
  return lesson.fetch(url.origin + url.pathname + (session ? "?session=" + session : ""), {
    method: request.method,
    body,
  });
}

export default {
  async fetch(request, env) {
    const response = await route(request, env).catch(
      () => new Response("Could not reach the tutor.", { status: 503 }),
    );
    if (response.webSocket) return response;
    const result = new Response(response.body, response);
    const engineAsset = /^\/speech\/(espeak-ng\.|ort-wasm-|model-)/.test(new URL(request.url).pathname);
    result.headers.set(
      "Cache-Control",
      engineAsset && response.ok ? "private, max-age=86400" : "private, no-store",
    );
    result.headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; connect-src 'self' wss://lingua.haffi.dev; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    result.headers.set("X-Content-Type-Options", "nosniff");
    return result;
  },
} satisfies ExportedHandler<Env>;
