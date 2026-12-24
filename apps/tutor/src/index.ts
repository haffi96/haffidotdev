import { getAgentByName } from "agents";
import { alignWords } from "./word-timing";
import { Call, englishVoice } from "./call-agent";
import { spokenText } from "./call-audio";
import { defaultSpeaker, isKokoroSpeaker, isSpeaker, kokoroTextLimit } from "./voices";
import { DurableObject } from "cloudflare:workers";
import { OpenCodeHarness, type OpenCodeSession } from "agents/harness/opencode";
import { Lifecycle } from "agents/lifecycle";
import {
  collectionOf,
  isLanguage,
  languages,
  lessonId,
  type LessonSummary,
  type Language,
  type Message,
} from "./languages";
import { audioBase64, modelInput, notePrefix, processNote, userMessage, voiceTurn } from "./listen";
import { defaultVoices, isExampleVoice } from "./example-voices";
import { maxPracticeBytes, practiceTarget } from "./practice";
import { validNote } from "./voice-note";
import { prompts } from "./prompts";
import { paidVoices, voiceSettings } from "./voice-settings";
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

// Persist the call or chat stream ID with its input so only the matching
// live request receives the model stream while OpenCode persists the turn.
const callPrefix = "[Lingua call ";
const callMarker = /^\[Lingua call ([a-f0-9-]+)\] /;
const streamPrefix = "[Lingua stream ";
const streamMarker = /^\[Lingua stream ([a-f0-9-]+)\] /;
interface LiveTurn {
  session?: OpenCodeSession;
  interrupted: boolean;
  respond: (response: Response) => void;
}
interface ChatStream {
  controller: AbortController;
  attach: (stream: ReadableStream<Uint8Array>) => void;
}

async function createTutor(
  storage: DurableObjectStorage,
  ai: Ai,
  language: Language,
  calls: Map<string, LiveTurn>,
  streams: Map<string, ChatStream>,
) {
  // The SDK is a separate module, loaded by the first lesson, to stay within Worker startup
  // CPU limits. See opencode/build.mjs.
  const { OpenCodeWorkerd } = await import("./opencode-sdk.mjs");
  const subject = languages[language];
  const fictional = collectionOf(language) === "Fictional";
  const system = `You are Lingua, a conversational ${subject.name} tutor. ${prompts[language]}
${fictional ? "Prefer the supplied reference for quizzes and corrections. Separate original practice scenes from published material. Never invent vocabulary or claim a reconstruction is documented. If unsure, say so and offer a known alternative." : ""}
Start at beginner level and adapt to the learner's replies. Explain in English unless asked otherwise.
Quote only the text the learner supplies. Label invented practice passages. Never invent quotations or citations. Say when a reading is uncertain.
Stay focused on language, literature and historical context. You have no tools or access to files.`;

  return OpenCodeWorkerd.create({
    storage,
    models: { fetch: false, snapshot: false },
    config: {
      automations: false,
      default_agent: "tutor",
      // Lingua already titles lessons from the first message. Generating a
      // second title would spend a model request and include internal metadata.
      agents: { tutor: { mode: "primary", system }, title: { disabled: true } },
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
        .slice(-25);
      const last = recent.at(-1);
      const callId = last?.role === "user" && callMarker.exec(last.content)?.[1];
      const streamId = last?.role === "user" && streamMarker.exec(last.content)?.[1];
      const prompt = system + (callId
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
      const conversation = recent.map(({ role, content }) => ({
        role,
        content:
          role === "user"
            ? modelInput(content.replace(streamMarker, "").replace(callMarker, ""))
            : content,
      }));
      const stream = await ai.run(
        "@cf/zai-org/glm-5.3",
        {
          messages: [{ role: "system", content: prompt }, ...conversation],
          stream: true,
          reasoning_effort: "low",
          max_completion_tokens: callId ? 1024 : 2048,
        },
        { signal: request.signal },
      );
      const turn = callId && calls.get(callId);
      if (turn && !turn.interrupted) {
        // OpenCode persists this same turn while Voice Agents starts speaking the first sentence.
        const [history, speech] = stream.tee();
        turn.respond(new Response(speech));
        return new Response(history, { headers: { "Content-Type": "text/event-stream" } });
      }
      const liveChat = streamId && streams.get(streamId);
      if (liveChat && !liveChat.controller.signal.aborted) {
        const [history, client] = stream.tee();
        liveChat.attach(client);
        return new Response(history, { headers: { "Content-Type": "text/event-stream" } });
      }
      return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
    },
  });
}

export class Lesson extends DurableObject<Env> {
  private readonly calls = new Map<string, LiveTurn>();
  private readonly streams = new Map<string, ChatStream>();
  private readonly writing = new Set<string>();
  private readonly harness = new OpenCodeHarness({
    defaults: { agent: "tutor" },
    opencode: ({ storage }) => {
      const language = this.ctx.id.name?.split(":")[0];
      if (!language || !isLanguage(language)) throw new Error("Unknown language");
      return createTutor(storage, this.env.AI, language, this.calls, this.streams);
    },
  });
  private readonly lifecycle = Lifecycle.install(this).use(this.harness);

  // Native RPC deliberately reads only the index. Listing all six languages
  // should not start six OpenCode hosts.
  async listLessons() {
    return Array.from(
      this.ctx.storage.kv.list<Entry>({ prefix: "lesson:" }),
      ([, { id, title, updated }]) => ({ id, title, updated }),
    );
  }

  async interruptCall(id: string) {
    const turn = this.calls.get(id);
    if (!turn) return;
    turn.interrupted = true;
    await turn.session?.abort(id);
  }

  async onRequest(request: Request) {
    const url = new URL(request.url);
    const kv = this.ctx.storage.kv;
    const id = url.searchParams.get("session") || kv.get<string>("latest") || crypto.randomUUID();
    const entry = kv.get<Entry>("lesson:" + id);
    if (request.method === "GET") return this.history(entry);
    // Guard creation and submission before the first await. session.busy()
    // also covers work the harness recovered after the object restarted.
    if (this.writing.has(id)) return lessonBusy();
    this.writing.add(id);
    // Only the Call object can use this internal route. Return the stream as
    // soon as it opens while OpenCode continues writing the same response.
    const callId = url.pathname.match(/^\/call\/([a-f0-9-]+)$/)?.[1];
    const wantsStream =
      !callId &&
      request.method === "POST" &&
      Boolean(request.headers.get("Accept")?.includes("text/event-stream"));
    const run = () =>
      this.write(request, id, entry, callId).finally(() => {
        this.writing.delete(id);
        if (callId) this.calls.delete(callId);
      });
    if (wantsStream) return this.writeStream(request, id, entry);
    if (!callId) return run();
    return new Promise<Response>((respond) => {
      this.calls.set(callId, { respond, interrupted: false });
      const noStream = () => respond(new Response(null, { status: 502 }));
      this.ctx.waitUntil(run().then(noStream, noStream));
    });
  }

  private async listHistory(entry: Entry, limit = 150) {
    // session.history() loads the entire transcript. Use the harness's
    // current host for a bounded page and never cache it across idle closes.
    const host = await this.harness.opencode();
    const { data } = await host.message.list({ sessionID: entry.sessionID, limit, order: "desc" });
    const history: Message[] = [];
    for (const message of data.reverse()) {
      if (message.type === "user") {
        const clean = message.text.replace(streamMarker, "");
        history.push(
          callMarker.test(clean)
            ? { role: "user", text: clean.replace(callMarker, "") }
            : userMessage(clean),
        );
      }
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

  private async history(entry?: Entry) {
    if (!entry) return Response.json([]);
    return Response.json(await this.listHistory(entry));
  }

  private async writeStream(request: Request, id: string, entry?: Entry) {
    const kv = this.ctx.storage.kv;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.writing.delete(id);
    };
    try {
      const existing = entry && this.harness.session(entry.sessionID);
      if (existing && (await existing.busy())) {
        release();
        return lessonBusy();
      }
      const text = await request.text();
      const session = existing ?? (await this.harness.sessions.create());
      const lesson: Entry = {
        id,
        sessionID: session.id,
        title: entry?.title ?? lessonTitle(text),
        updated: Date.now(),
      };
      kv.put<Entry>("lesson:" + id, lesson);
      kv.put("latest", id);

      const streamId = crypto.randomUUID();
      const encoder = new TextEncoder();
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const writer = writable.getWriter();
      const send = (event: string, data: unknown) =>
        writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));

      const controller = new AbortController();
      let pumpController: AbortController | undefined;
      let pump: Promise<void> = Promise.resolve();
      let attachCount = 0;
      this.streams.set(streamId, {
        controller,
        attach: (modelStream) => {
          // If OpenCode retries a dropped model stream, cancel the prior pump
          // and tell the browser to clear any partial text before new deltas arrive.
          pumpController?.abort();
          const current = new AbortController();
          pumpController = current;
          const isRetry = ++attachCount > 1;
          const prev = pump;
          pump = (async () => {
            await prev.catch(() => {});
            if (controller.signal.aborted || current.signal.aborted) return;
            if (isRetry) await send("reset", null).catch(() => {});
            const signal = AbortSignal.any([controller.signal, current.signal]);
            try {
              for await (const part of spokenText(modelStream, signal)) {
                if (part.type === "text-delta") {
                  await send("delta", part.text);
                }
              }
            } catch {
              // The session wait result below reports final completion or error.
            }
          })();
        },
      });

      const voiceId = voiceTurn(text)?.voice.id;
      const input = streamPrefix + streamId + "] " + text;
      let operationId: string;
      try {
        ({ operationId } = await session.submit(input, { operationId: voiceId }));
      } catch (error) {
        this.streams.delete(streamId);
        await writer.close().catch(() => {});
        throw error;
      }

      this.ctx.waitUntil(
        (async () => {
          try {
            const result = await session.wait(operationId, AbortSignal.timeout(60000));
            await Promise.race([pump, scheduler.wait(5000)]);
            if (result.status !== "done") {
              await send("error", "The tutor couldn't reply. Please try again.");
              return;
            }
            // Build `done` from persisted OpenCode history so retries or dropped
            // stream frames can never diverge from saved lesson history.
            if (voiceId) {
              const recent = await this.listHistory(lesson, 150);
              const matchedIndex = recent.findIndex(
                (m) => m.role === "user" && m.voice?.id === voiceId,
              );
              if (matchedIndex < 0 || recent[matchedIndex + 1]?.role !== "assistant") {
                await send("error", "The tutor couldn't reply. Please try again.");
                return;
              }
              await send("done", {
                messages: recent.slice(matchedIndex, matchedIndex + 2),
                title: lesson.title,
                updated: lesson.updated,
              });
              return;
            }
            const recent = await this.listHistory(lesson, 4);
            const pair = recent.slice(-2);
            if (pair.length < 2 || pair.at(-1)?.role !== "assistant") {
              await send("error", "The tutor couldn't reply. Please try again.");
              return;
            }
            await send("done", {
              messages: pair,
              title: lesson.title,
              updated: lesson.updated,
            });
          } catch {
            controller.abort();
            pumpController?.abort();
            await session.abort(operationId).catch(() => {});
            await send("error", "The tutor couldn't reply. Please try again.").catch(() => {});
          } finally {
            this.streams.delete(streamId);
            release();
            await writer.close().catch(() => {});
          }
        })(),
      );

      return new Response(readable, {
        headers: { "Content-Type": "text/event-stream" },
      });
    } catch (error) {
      release();
      throw error;
    }
  }

  private async write(request: Request, id: string, entry?: Entry, callId?: string) {
    const kv = this.ctx.storage.kv;
    const existing = entry && this.harness.session(entry.sessionID);
    if (existing && (await existing.busy())) return lessonBusy();
    if (request.method === "DELETE") {
      if (entry) {
        const host = await this.harness.opencode();
        await host.sessions.remove({ sessionID: entry.sessionID });
      }
      kv.delete("lesson:" + id);
      if (kv.get("latest") === id) {
        const [next] = (await this.listLessons()).sort((a, b) => b.updated - a.updated);
        if (next) kv.put("latest", next.id);
        else kv.delete("latest");
      }
      return Response.json([]);
    }
    const text = await request.text();
    const turn = callId ? this.calls.get(callId) : undefined;
    if (turn?.interrupted) return new Response(null, { status: 204 });
    const session = existing ?? (await this.harness.sessions.create());
    const lesson: Entry = {
      id,
      sessionID: session.id,
      title: entry?.title ?? lessonTitle(text),
      updated: Date.now(),
    };
    kv.put<Entry>("lesson:" + id, lesson);
    kv.put("latest", id);

    const input = callId ? callPrefix + callId + "] " + text : text;
    const { operationId } = await session.submit(input, {
      operationId: callId ?? voiceTurn(text)?.voice.id,
    });
    if (turn) {
      turn.session = session;
      if (turn.interrupted) await session.abort(operationId);
    }
    try {
      const result = await session.wait(operationId, AbortSignal.timeout(60000));
      if (result.status !== "done")
        return new Response("The tutor couldn't reply. Please try again.", { status: 502 });
    } catch (error) {
      await session.abort(operationId);
      throw error;
    }
    return callId ? new Response(null, { status: 204 }) : this.history(lesson);
  }
}

function lessonBusy() {
  return new Response("A lesson is already in progress. Try again in a moment.", { status: 409 });
}

// Keep pre-harness indexes and unprefixed OpenCode tables outside the new namespace.
function lessonName(language: Language, browser: string) {
  return `${language}:${browser}:harness`;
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

async function homePage(request: Request, env: Env) {
  const page = await env.ASSETS.fetch(new URL("/", request.url));
  if (!page.ok) return new Response("Could not load Lingua.", { status: 503 });
  const html = await page.text();
  return new Response(paidVoices(request, env) ? html.replace("<html ", "<html data-owner ") : html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/settings") return Response.redirect(url.origin + "/settings/voices", 302);
  if (url.pathname.startsWith("/settings/voices/")) return voiceSettings(request, env);
  if (request.method === "GET") {
    if (url.pathname === "/" || url.pathname === "/settings/voices") {
      const response = url.pathname === "/"
        ? await homePage(request, env)
        : await voiceSettings(request, env);
      if (!browserId(request)) {
        response.headers.append(
          "Set-Cookie",
          `${cookieName}=${crypto.randomUUID()}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=31536000`,
        );
      }
      return response;
    }
    if (
      url.pathname.startsWith("/speech/") ||
      url.pathname.startsWith("/fonts/") ||
      /^\/app(-[\w-]+)?\.(js|css)$/.test(url.pathname) ||
      ["/boot.js", "/icon.svg", "/lingua.svg", "/apple-touch-icon.png"].includes(url.pathname)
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
        const entries = await env.LESSONS.getByName(lessonName(language, id)).listLessons();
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
    if (!isKokoroSpeaker(speaker) && !paidVoices(request, env))
      return new Response("Unlock paid voices in settings.", { status: 403 });
    if (!(await env.CALL_LIMIT.limit({ key })).success) return limited();
    const name = lessonName(call, id);
    const lesson = env.LESSONS.idFromName(name);
    // Keep one Call DO per browser/language and pass voice/pace per connection
    // so changing voice or speed avoids a cold Durable Object start.
    const pace = url.searchParams.get("pace");
    const mode = pace === "slow" || pace === "normal" ? pace : "";
    const agent = await getAgentByName(env.CALLS, `${call}-${lesson}`);
    const headers = new Headers(request.headers);
    headers.delete("Cookie");
    headers.set("X-Lingua-Session", session ?? "");
    headers.set("X-Lingua-IP", key);
    headers.set("X-Lingua-Lesson", name);
    headers.set("X-Lingua-Speaker", speaker);
    headers.set("X-Lingua-Example", example);
    headers.set("X-Lingua-Pace", mode);
    return agent.fetch(url.origin + url.pathname, { headers });
  }
  const practice = url.pathname === "/practice/chakobsa";
  if (
    request.method === "POST" &&
    (practice || spoken || url.pathname === "/speak" || url.pathname === "/narrate")
  ) {
    if (!(await env.VOICE_LIMIT.limit({ key })).success) return limited();
  }
  if (practice) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const target = practiceTarget(request.headers.get("X-Lingua-Expression") ?? "");
    const size = Number(request.headers.get("Content-Length"));
    if (
      !browserId(request) || !target ||
      request.headers.get("Content-Type") !== "audio/wav" ||
      !Number.isInteger(size) || size <= 44 || size > maxPracticeBytes
    ) return new Response(null, { status: 400 });
    const audio = await request.arrayBuffer();
    if (audio.byteLength !== size || !validNote(new Uint8Array(audio)))
      return new Response(null, { status: 400 });

    // Keep the target out of inference. Only a match decision returns to the browser.
    const result = await env.SPEECH.getByName("tutor-practice").fetch("https://speech.internal/practice", {
      method: "POST",
      signal: request.signal,
      body: audio,
    });
    if (!result.ok) return new Response(null, { status: 503 });
    const { phrase } = await result.json<{ phrase: string | null }>();
    return Response.json({ matched: phrase === target });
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
      Array.from(data.text).length > (isKokoroSpeaker(data.speaker) ? kokoroTextLimit : 1000)
    )
      return new Response(null, { status: 400 });
    if (!isKokoroSpeaker(data.speaker) && !paidVoices(request, env))
      return new Response("Unlock paid voices in settings.", { status: 403 });
    const audio = await englishVoice(env, data.speaker).synthesize(data.text, request.signal);
    if (!audio?.byteLength) return new Response(null, { status: 502 });
    // Kokoro stays self-hosted. The player estimates timing from the waveform.
    if (isKokoroSpeaker(data.speaker))
      return new Response(audio, { headers: { "Content-Type": "audio/wav" } });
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
    const result = await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
      audio: audioBase64(bytes),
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
      if (
        !body ||
        body.length > 2000 ||
        body.startsWith(notePrefix) ||
        body.startsWith(callPrefix) ||
        body.startsWith(streamPrefix)
      )
        return new Response("Use 1 to 2,000 characters.", { status: 400 });
    }
  }
  // Never route anonymous traffic to the original language-only objects.
  const lesson = env.LESSONS.getByName(lessonName(language, id));
  const accept = request.headers.get("Accept");
  return lesson.fetch(url.origin + url.pathname + (session ? "?session=" + session : ""), {
    method: request.method,
    headers: accept ? { Accept: accept } : undefined,
    body,
  });
}

function cacheControl(request: Request, response: Response) {
  if (request.method !== "GET" || (!response.ok && response.status !== 304))
    return "private, no-store";
  const path = new URL(request.url).pathname;
  // Content-hashed Vite entry/chunks/CSS, fonts, and versioned ONNX parts are immutable.
  if (/^\/fonts\/|^\/speech\/model-|^\/app-[\w-]+\.(?:js|css)$/.test(path))
    return "public, max-age=31536000, immutable";
  if (
    /^\/speech\/(?:espeak-ng\.|ort-wasm-|.*\.wav$|credits\.txt$|LICENSE\.txt$)|^\/(?:icon\.svg|lingua\.svg|apple-touch-icon\.png)$/.test(
      path,
    )
  )
    return "public, max-age=86400, stale-while-revalidate=604800";
  // Unhashed assets revalidate via ETag so deploys never serve mismatched bundles.
  if (
    /^\/(?:boot\.js|app\.(?:js|css)|speech\/voice-worker\.js|settings\/voices\/(?:style\.css|client\.js))$/.test(
      path,
    )
  )
    return "public, no-cache";
  return "private, no-store";
}

export default {
  async fetch(request, env) {
    const response = await route(request, env).catch(
      () => new Response("Could not reach the tutor.", { status: 503 }),
    );
    if (response.webSocket) return response;
    const result = new Response(response.body, response);
    result.headers.set("Cache-Control", cacheControl(request, response));
    result.headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; connect-src 'self' wss://lingua.haffi.dev; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    result.headers.set("X-Content-Type-Options", "nosniff");
    return result;
  },
} satisfies ExportedHandler<Env>;
