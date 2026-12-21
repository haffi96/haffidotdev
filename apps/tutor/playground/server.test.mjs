import test from "node:test";
import assert from "node:assert/strict";
import { playground } from "./server.mjs";
import { catalogue, hostedAudio, ProviderError } from "./providers.mjs";

const keys = {
  INWORLD_API_KEY: "example-private-inworld",
  OPENCODE_API_KEY: "example-private-opencode",
  ELEVENLABS_API_KEY: "example-private-eleven",
};
const sample = { id: "basic", language: "klingon", voice: "Lingua Basic", text: "nuqneH" };

test("playground serves local audio and rejects other origins and unsupported models", async (t) => {
  const server = await playground({});
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const post = (data, source = origin, path = "/render") =>
    fetch(origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: source },
      body: JSON.stringify(data),
    });
  assert.equal((await fetch(origin + "/.dev.vars")).status, 404);
  assert.equal((await post(sample, "https://example.org")).status, 403);
  assert.equal((await post({ ...sample, text: "x".repeat(301) })).status, 400);
  assert.equal((await post({ ...sample, id: "eleven_v4" })).status, 400);
  assert.equal((await post({ ...sample, id: "kokoro", voice: "../private" })).status, 400);
  assert.equal((await post({ ...sample, id: "latin" })).status, 400);
  const response = await post(sample);
  assert.equal(response.headers.get("content-type"), "audio/wav");
  assert.equal(Buffer.from(await response.arrayBuffer()).toString("ascii", 0, 4), "RIFF");
  assert.ok((await (await post(sample, origin, "/ipa")).text()).length);
});

test("hosted adapters use fixed endpoints, separate credentials and correct audio formats", async (t) => {
  const models = catalogue(keys);
  assert.ok(!JSON.stringify(models).includes("example-private"));
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, headers: options.headers, body: JSON.parse(options.body) });
    if (url.includes("inworld")) return Response.json({ audioContent: "YWJj" });
    if (url.includes("elevenlabs"))
      return new Response("abc", { headers: { "Content-Type": "audio/mpeg" } });
    return new Response(
      'data: {"type":"speech.audio.delta","audio":"YQ=="}\n\ndata: {"type":"speech.audio.delta","audio":"YmM="}\n\ndata: {"type":"speech.audio.done","usage":{"cost":0.001}}\n\n',
    );
  });
  for (const model of models.filter((m) => !["Local", "Cloudflare"].includes(m.provider))) {
    const result = await hostedAudio(model, { ...sample, voice: model.voices[0], ipa: "nuq nɛx" }, keys);
    const { url, headers, body } = calls.at(-1);
    assert.equal(result.audio.toString(), "abc");
    if (model.provider === "Inworld") {
      assert.equal(url, "https://api.inworld.ai/tts/v1/voice");
      assert.equal(headers.Authorization, "Basic " + keys.INWORLD_API_KEY);
      assert.equal(body.text, "/nuq/ /nɛx/");
    } else if (model.provider === "ElevenLabs") {
      assert.equal(headers["xi-api-key"], keys.ELEVENLABS_API_KEY);
      assert.equal(body.model_id, model.id);
      assert.equal(body.text, model.id === "eleven_v4" ? "/nuq/ /nɛx/" : sample.text);
    } else {
      assert.equal(headers.Authorization, "Bearer " + keys.OPENCODE_API_KEY);
      assert.equal(body.input, sample.text);
      assert.equal(body.response_format, model.id.startsWith("gemini") ? "wav" : "mp3");
      assert.equal(result.cost, 0.001);
    }
  }
  assert.equal(calls.length, 10);
});

test("provider errors exclude any private details from the response", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("private details", { status: 402 }));
  const model = catalogue(keys).find((m) => m.id === "kokoro-82m");
  await assert.rejects(
    hostedAudio(model, sample, keys),
    (error) => error instanceof ProviderError && error.message === "Insufficient balance (402)",
  );
});

test("Cloudflare Inworld uses the AI binding and fetches only audio without credentials", async (t) => {
  const model = catalogue({}).find((m) => m.provider === "Cloudflare");
  assert.ok(!model.missing);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://example.org/clip.mp3");
    assert.equal(options.headers, undefined);
    return new Response("abc", { headers: { "Content-Type": "audio/mpeg" } });
  });
  const clip = await hostedAudio(model, { ...sample, voice: "Hades" }, keys, async (id, input) => {
    assert.equal(id, "inworld/tts-2");
    assert.equal(input.voice_id, "Hades");
    assert.equal(input.text, sample.text);
    return { audio: "https://example.org/clip.mp3" };
  });
  assert.equal(clip.audio.toString(), "abc");
});
