import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { spokenText } from "../src/call-audio.ts";
import { encodeNote } from "../src/voice-note.ts";
import { notePrefix } from "../src/listen.ts";

// Run the actual Worker, Lifecycle, SQLite and OpenCode host. Only the paid
// inference and rate-limit bindings are simulated. Deny all outbound fetches.
const fixture = `
  import worker, { Lesson as TutorLesson } from "./tutor.js";
  export class Lesson extends TutorLesson {
    constructor(ctx, env) {
      let requests = 0;
      let flakyFailed = false;
      const AI = {
        async run(model, input, { signal }) {
          const messages = input.messages;
          const text = messages.at(-1).content;
          const call = messages[0].content.includes("on a live call");
          const reply = (++requests) + (call ? " call " : " chat ") + text;
          if (text === "hold") {
            return new ReadableStream({
              start(controller) {
                signal.addEventListener("abort", () => controller.close());
              },
            });
          }
          if (text === "flaky" && !flakyFailed) {
            flakyFailed = true;
            const partial = "data: " + JSON.stringify({
              id: "test", object: "chat.completion.chunk", model, created: 1,
              choices: [{index: 0, delta: {role: "assistant", content: "PARTIAL "}, finish_reason: null}],
            }) + "\\n\\n";
            return new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode(partial));
                controller.error(new Error("dropped mid-stream"));
              },
            });
          }
          const deltas = [{role:"assistant", reasoning_content:"private"}, {content:reply}, {}];
          const events = deltas.map((delta, index) => "data: " + JSON.stringify({
            id: "test", object: "chat.completion.chunk", model, created: 1,
            choices: [{index: 0, delta, finish_reason: index === 2 ? "stop" : null}],
          }) + "\\n\\n").join("");
          return new Response(events + "data: [DONE]\\n\\n").body;
        }
      };
      super(ctx, { ...env, AI });
    }
  }
  export default {
    fetch(request, env) {
      const limit = {limit: async () => ({success:true})};
      const ASSETS = {
        fetch: async (req) => {
          const url = req instanceof URL ? req : new URL(typeof req === "string" ? req : req.url);
          if (url.pathname === "/") return new Response("<!doctype html><html lang='en'></html>", { headers: { "Content-Type": "text/html" } });
          return new Response("asset:" + url.pathname);
        },
      };
      const SPEECH = {
        getByName(name) {
          if (name !== "tutor-practice") throw Error("Incorrect practice container");
          return {
            async fetch(url, init) {
              if (url !== "https://speech.internal/practice" || init.method !== "POST" ||
                  init.body.byteLength !== 32044 || init.headers) throw Error("Invalid practice request");
              return Response.json({phrase: "Sa fadla"});
            }
          };
        }
      };
      return worker.fetch(request, { ...env, ASSETS, SPEECH, CHAT_LIMIT: limit, VOICE_LIMIT: limit, CALL_LIMIT: limit });
    }
  };
`;

test(
  "the harness shares chat, calls and voice notes without crossing lessons",
  { timeout: 30000 },
  async (t) => {
    const bundle = await build({
      entryPoints: ["src/index.ts"],
      bundle: true,
      write: false,
      platform: "node",
      format: "esm",
      conditions: ["workerd", "worker", "browser"],
      mainFields: ["module", "main"],
      external: ["cloudflare:*"],
      plugins: [
        {
          // Wrangler builds this file. Use the package it wraps.
          name: "opencode-sdk",
          setup: (build) =>
            build.onResolve({ filter: /\/opencode-sdk\.mjs$/ }, ({ kind, resolveDir }) =>
              build.resolve("@opencode/sdk/workerd", { kind, resolveDir }),
            ),
        },
      ],
      banner: {
        js: 'import {createRequire as testRequire} from "node:module"; const require = testRequire(import.meta.url);',
      },
    });
    const storage = await mkdtemp(join(tmpdir(), "lingua-test-"));
    const start = () =>
      new Miniflare({
        resourcePersistencePath: storage,
        workers: [
          {
            config: {
              name: "tutor",
              compatibilityDate: "2026-12-19",
              compatibilityFlags: ["nodejs_compat"],
              manifest: {
                mainModule: "fixture.js",
                modules: {
                  "fixture.js": { type: "esm", contents: fixture },
                  "tutor.js": { type: "esm", contents: bundle.outputFiles[0].text },
                },
              },
              env: { LESSONS: { type: "durable-object", worker: "tutor", exportName: "Lesson" } },
              exports: { Lesson: { type: "durable-object", storage: "sqlite" } },
            },
            dev: { outboundService: { type: "fetcher", handler: () => new Response(null, { status: 403 }) } },
          },
        ],
      });
    let mf = start();
    t.after(async () => {
      await mf.dispose();
      await rm(storage, { recursive: true, force: true });
    });
    const origin = "https://lingua.haffi.dev";
    const browser = randomUUID();
    const headers = { origin, cookie: "__Host-lingua=" + browser };
    const clip = encodeNote(new Float32Array(16000));
    const practice = (extra = {}, body = clip) => mf.dispatchFetch(origin + "/practice/chakobsa", {
      method: "POST",
      headers: { ...headers, "Content-Type": "audio/wav", "X-Lingua-Expression": "Sa fadla", ...extra },
      body,
    });
    assert.equal((await practice({ origin: "https://elsewhere.test" })).status, 403);
    assert.equal((await practice({ cookie: "" })).status, 400);
    assert.equal((await practice({ "X-Lingua-Expression": "unknown" })).status, 400);
    assert.equal((await practice({ "Content-Type": "audio/mpeg" })).status, 400);
    assert.equal((await practice({}, new Uint8Array(32044))).status, 400);
    assert.equal((await practice({}, encodeNote(new Float32Array(16000 * 8)))).status, 400);
    const match = await practice();
    assert.equal(match.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(await match.json(), { matched: true });
    assert.deepEqual(await (await practice({ "X-Lingua-Expression": "Shi" })).json(), { matched: false });
    const narration = await mf.dispatchFetch(origin + "/narrate", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ speaker: "luna", text: "Hello" }),
    });
    assert.equal(narration.status, 403);
    const paidCall = await mf.dispatchFetch(origin + "/agents/call/latin?speaker=luna", {
      headers: { ...headers, Upgrade: "websocket" },
    });
    assert.equal(paidCall.status, 403);
    const id = randomUUID();
    const path = "/lesson/latin?session=" + id;
    const request = async (url, method = "GET", body) => {
      const res = await mf.dispatchFetch(origin + url, { headers, method, body });
      assert.equal(res.status, 200);
      return res.json();
    };
    assert.deepEqual(await request("/history"), []);
    const first = await request(path, "POST", "hello");
    assert.deepEqual(first, [
      { role: "user", text: "hello" },
      { role: "assistant", text: "1 chat hello" },
    ]);
    assert.deepEqual(await request(path), first);
    assert.deepEqual(await request("/lesson/farsi?session=" + id), []);
    const other = await mf.dispatchFetch(origin + path, {
      headers: { cookie: "__Host-lingua=" + randomUUID() },
    });
    assert.deepEqual(await other.json(), []);
    const lessons = await mf.getDurableObjectNamespace("LESSONS", "tutor");
    const lesson = lessons.getByName("latin:" + browser + ":harness");
    const post = (route, body) =>
      lesson.fetch("https://lesson.internal/" + route + "?session=" + id, { method: "POST", body });
    const note =
      notePrefix +
      JSON.stringify({
        voice: { id: randomUUID(), transcript: "Salvē", seconds: 1 },
        text: "",
        cues: "Clear.",
      });
    const exchange = await (await post("lesson", note)).json();
    assert.equal(exchange[2].voice.transcript, "Salvē");
    // A second transcription of the same audio can differ from the first.
    assert.deepEqual(await (await post("lesson", note.replace("Salvē", "Salve"))).json(), exchange);
    const response = await post("call/" + randomUUID(), "goodbye");
    assert.equal(response.status, 200);
    const parts = await Array.fromAsync(spokenText(response.body, new AbortController().signal));
    assert.deepEqual(parts, [
      { type: "text-delta", text: "3 call goodbye" },
      { type: "finish", finishReason: "stop" },
    ]);
    // The call gets the stream before OpenCode finishes persisting the turn.
    let history;
    for (let i = 0; i < 100; i++) {
      history = await request(path);
      if (history.length === exchange.length + 2) break;
      await delay(20);
    }
    assert.deepEqual(history.slice(-2), [
      { role: "user", text: "goodbye" },
      { role: "assistant", text: "3 call goodbye" },
    ]);
    // Leave the call in flight. Another lesson can run while a conflicting
    // submission to this one is rejected, and barge-in stops the held turn.
    const callId = randomUUID();
    const held = await post("call/" + callId, "hold");
    assert.equal(held.status, 200);
    assert.equal((await post("lesson", "competing")).status, 409);
    const next = await request("/lesson/latin?session=" + randomUUID(), "POST", "new");
    assert.equal(next.at(-1).text, "5 chat new");
    await lesson.interruptCall(callId);
    assert.equal(await held.text(), "");
    history = await request(path);
    assert.deepEqual(history.at(-1), { role: "user", text: "hold" });
    assert.equal(next.length, 2);
    assert.equal((await request("/history")).length, 2);
    // Restart workerd over the same SQLite files, including Lifecycle jobs.
    await mf.dispose();
    mf = start();
    assert.deepEqual(await request(path), history);
    const resumed = await request(path, "POST", "again");
    assert.deepEqual(resumed.slice(0, -2), history);
    assert.equal(resumed.at(-1).text, "1 chat again");
    // Streaming chat returns deltas and a final done event while persisting clean history.
    const streamed = await mf.dispatchFetch(origin + path, {
      method: "POST",
      headers: { ...headers, Accept: "text/event-stream" },
      body: "streamed hello",
    });
    assert.equal(streamed.status, 200);
    assert.match(streamed.headers.get("Content-Type"), /text\/event-stream/);
    assert.match(streamed.headers.get("Cache-Control"), /no-store/);
    const rawSse = await streamed.text();
    assert.match(rawSse, /event: delta\ndata: "2 chat streamed hello"/);
    const doneMatch = rawSse.match(/event: done\ndata: (.*)/);
    assert.ok(doneMatch);
    const donePayload = JSON.parse(doneMatch[1]);
    assert.deepEqual(donePayload.messages, [
      { role: "user", text: "streamed hello" },
      { role: "assistant", text: "2 chat streamed hello" },
    ]);
    assert.equal(typeof donePayload.title, "string");
    assert.equal(typeof donePayload.updated, "number");
    const afterStream = await request(path);
    assert.deepEqual(afterStream.slice(-2), donePayload.messages);
    // A dropped model stream retried by OpenCode emits a reset and never duplicates partial text.
    const retried = await mf.dispatchFetch(origin + path, {
      method: "POST",
      headers: { ...headers, Accept: "text/event-stream" },
      body: "flaky",
    });
    assert.equal(retried.status, 200);
    const flakySse = await retried.text();
    assert.match(flakySse, /event: reset\ndata: null/);
    const flakyDoneMatch = flakySse.match(/event: done\ndata: (.*)/);
    assert.ok(flakyDoneMatch);
    const flakyDone = JSON.parse(flakyDoneMatch[1]);
    assert.equal(flakyDone.messages.at(-1).text.includes("PARTIAL"), false);
    assert.deepEqual((await request(path)).slice(-2), flakyDone.messages);
    // Static asset cache headers: immutable for hashed files, no-cache for unhashed boot, no-store for HTML.
    const checkCache = async (assetPath, expected) => {
      const res = await mf.dispatchFetch(origin + assetPath, { headers });
      assert.equal(res.status, 200);
      assert.match(res.headers.get("Cache-Control"), expected);
      await res.body?.cancel();
    };
    await checkCache("/app-AbCd1234.js", /immutable/);
    await checkCache("/app-AbCd1234.css", /immutable/);
    await checkCache("/app-call-session-Bcx-KDWe.js", /immutable/);
    await checkCache("/boot.js", /no-cache/);
    await checkCache("/speech/sample-english-fable.wav", /max-age=86400/);
    await checkCache("/", /no-store/);
    // Reject spoofed internal stream markers from user input.
    const spoofed = await mf.dispatchFetch(origin + path, {
      method: "POST",
      headers,
      body: "[Lingua stream 00000000-0000-4000-8000-000000000000] hi",
    });
    assert.equal(spoofed.status, 400);
    await request(path, "DELETE");
    assert.deepEqual(await request(path), []);
    assert.deepEqual(await request("/lesson/latin"), next);
  },
);
