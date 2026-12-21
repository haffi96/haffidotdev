import { DurableObject } from "cloudflare:workers";
import type { OpenCodeWorkerd } from "@opencode/sdk/workerd";
import { isLanguage, languages, type Language, type Message } from "./languages";
import { page } from "./page";
import { speak, Speech } from "./speech-container";
export { Speech };

interface Env {
  SPEECH: DurableObjectNamespace<Speech>;
  ASSETS: Fetcher;
  AI: Ai;
  LESSONS: DurableObjectNamespace<Lesson>;
  TUTOR_PASSWORD?: string;
}

const baseURL = "https://workers-ai.invalid/v1";

async function createTutor(storage: DurableObjectStorage, ai: Ai, language: Language) {
  // Defer SDK initialization until the first lesson to stay within Worker startup CPU limits.
  const { OpenCodeWorkerd } = await import("@opencode/sdk/workerd");
  const subject = languages[language];
  const system = `You are Scribe, a conversational ${subject.name} tutor. ${subject.prompt}
Start at beginner level and adapt to the learner's replies. Explain in English unless asked otherwise.
Give brief, natural replies in plain text, usually under 70 words. Avoid Markdown.
Wrap each short target-language word or phrase for audio playback in «…». Include at least one per reply.
Keep punctuation, English translations, and transliterations outside these markers. Mark Persian script only for Farsi.
For example, if teaching Latin, write «Salvē» means hello. Do not repeat that example for other languages.
When the student attempts an answer, acknowledge what works and explain one useful correction.
Ask one small follow-up question or give a short exercise. Allow the student to try before revealing the answer.
Only explain pronunciation when asked. Check each sound against the word before explaining it.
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
        .slice(-25);
      const stream = await ai.run("@cf/zai-org/glm-5.3", {
        messages: [{ role: "system", content: system }, ...recent],
        stream: true,
        reasoning_effort: "low",
        max_completion_tokens: 2048,
      });
      return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
    },
  });
}

export class Lesson extends DurableObject<Env> {
  private readonly host: Promise<OpenCodeWorkerd.Interface>;
  private busy = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const language = Object.keys(languages).find((key) => ctx.id.equals(env.LESSONS.idFromName(key)));
    if (!language || !isLanguage(language)) throw new Error("Unknown language");
    this.host = ctx.blockConcurrencyWhile(() => createTutor(ctx.storage, env.AI, language));
  }

  override async alarm() {
    await (await this.host).alarm();
  }

  override async fetch(request: Request) {
    if (this.busy)
      return new Response("A lesson is already in progress. Try again in a moment.", { status: 409 });
    this.busy = true;
    try {
      const host = await this.host;
      const kv = this.ctx.storage.kv;
      let sessionID = kv.get<string>("current");
      if (request.method === "DELETE") {
        if (sessionID) await host.sessions.remove({ sessionID });
        kv.delete("current");
        return Response.json([]);
      }
      if (request.method === "POST") {
        const text = (await request.text()).trim();
        if (!text || text.length > 2000)
          return new Response("Use 1 to 2,000 characters.", { status: 400 });
        if (!sessionID) {
          const session = await host.sessions.create({
            agent: "tutor",
            title: "Language lesson",
            location: { directory: "/lesson" },
          });
          sessionID = session.id;
          kv.put("current", sessionID);
        }
        await host.sessions.prompt({ sessionID, text });
        try {
          await host.experimental.session.wait({ sessionID }, { signal: AbortSignal.timeout(60000) });
        } catch (error) {
          await host.sessions.interrupt({ sessionID });
          throw error;
        }
      }
      if (!sessionID) return Response.json([]);
      const { data } = await host.message.list({ sessionID, limit: 150, order: "desc" });
      const history: Message[] = [];
      for (const message of data.reverse()) {
        if (message.type === "user") history.push({ role: "user", text: message.text });
        if (message.type === "assistant" && !message.error) {
          const text = message.content
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join("\n")
            .trim();
          if (text) history.push({ role: "assistant", text });
        }
      }
      if (request.method === "POST" && history.at(-1)?.role !== "assistant") {
        return new Response("The tutor couldn't reply. Please try again.", { status: 502 });
      }
      return Response.json(history);
    } finally {
      this.busy = false;
    }
  }
}

async function route(request: Request, env: Env): Promise<Response> {
  if (!env.TUTOR_PASSWORD) return new Response("Tutor sign-in is not configured.", { status: 503 });
  const expected = "Basic " + btoa("student:" + env.TUTOR_PASSWORD);
  const actual = request.headers.get("Authorization") ?? "";
  const encoder = new TextEncoder();
  if (
    actual.length !== expected.length ||
    !crypto.subtle.timingSafeEqual(encoder.encode(actual), encoder.encode(expected))
  ) {
    return new Response("Sign in to your lessons.", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Scribe", charset="UTF-8"' },
    });
  }

  const url = new URL(request.url);
  if (request.method === "GET") {
    if (url.pathname === "/")
      return new Response(page, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    if (url.pathname.startsWith("/speech/") || ["/style.css", "/chat.js"].includes(url.pathname))
      return env.ASSETS.fetch(request);
  }
  if (request.method !== "GET" && request.headers.get("Origin") !== url.origin)
    return new Response("Cross-origin request refused.", { status: 403 });
  if (url.pathname === "/speak") return speak(request, env.SPEECH);
  const spoken = url.pathname.match(/^\/transcribe\/(fa|la|en)$/)?.[1];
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
  const lesson = env.LESSONS.getByName(language);
  return lesson.fetch(url.href, { method: request.method, body: request.body });
}

export default {
  async fetch(request, env) {
    const response = await route(request, env).catch(
      () => new Response("Could not reach the tutor.", { status: 503 }),
    );
    const result = new Response(response.body, response);
    const engineAsset = /^\/speech\/(espeak-ng\.|ort-wasm-|model-)/.test(new URL(request.url).pathname);
    result.headers.set(
      "Cache-Control",
      engineAsset && response.ok ? "private, max-age=86400" : "private, no-store",
    );
    result.headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    result.headers.set("X-Content-Type-Options", "nosniff");
    return result;
  },
} satisfies ExportedHandler<Env>;
