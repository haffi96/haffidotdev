import test from "node:test";
import assert from "node:assert/strict";
import { voiceSettings } from "../src/voice-settings.ts";

const origin = "https://scribe.example";
const password = "example-test-code-that-is-long-enough";
const env = {
  VOICE_LAB_PASSWORD: password,
  CALL_LIMIT: { limit: async () => ({ success: true }) },
  VOICE_LIMIT: { limit: async () => ({ success: true }) },
};

function request(path, { cookie = "", source = origin, host = origin, body } = {}) {
  return new Request(host + "/settings/voices" + path, {
    method: body ? "POST" : "GET",
    headers: {
      cookie,
      origin: source,
      "Content-Length": String(Buffer.byteLength(String(body ?? ""))),
      ...(typeof body === "string" && { "Content-Type": "application/json" }),
    },
    body,
  });
}
async function signIn() {
  const reply = await voiceSettings(request("/login", { body: new URLSearchParams({ password }) }), env);
  assert.equal(reply.status, 303);
  const header = reply.headers.get("Set-Cookie");
  assert.match(
    header,
    /^__Host-scribe-voices=.*; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=28800/,
  );
  assert.ok(!header.includes(password));
  return header.split(";")[0];
}

test("voice settings fail closed and require the owner on every API", async () => {
  assert.equal((await voiceSettings(request(""), {})).status, 404);
  assert.equal((await voiceSettings(request(""), { VOICE_LAB_PASSWORD: "short" })).status, 404);
  const wrong = await voiceSettings(
    request("/login", { body: new URLSearchParams({ password: "wrong" }) }),
    env,
  );
  assert.equal(wrong.status, 401);
  assert.ok(!wrong.headers.has("Set-Cookie"));
  for (const path of ["/models", "/client.js", "/render", "/voices", "/ipa"]) {
    const body = ["/models", "/client.js"].includes(path) ? undefined : "{}";
    assert.equal((await voiceSettings(request(path, { body }), env)).status, 403);
  }
});

test("the session is time limited, host bound, tamper resistant and cleared on sign out", async (t) => {
  const cookie = await signIn();
  const get = (opts) => voiceSettings(request("/models", { cookie, ...opts }), env);
  assert.equal((await get()).status, 200);
  assert.equal((await get({ host: "https://other.example" })).status, 403);
  assert.equal((await get({ cookie: cookie.replace(/=\d+\./, "=9999999999.") })).status, 403);
  assert.equal(
    (
      await voiceSettings(
        request("/render", { cookie, body: "{}", source: "https://other.example" }),
        env,
      )
    ).status,
    403,
  );
  const out = await voiceSettings(request("/logout", { cookie, body: "{}" }), env);
  assert.match(out.headers.get("Set-Cookie"), /Max-Age=0/);
  const future = Date.now() + 9 * 3600000;
  t.mock.method(Date, "now", () => future);
  assert.equal((await get()).status, 403);
});

test("only allowed voices and models reach the container, with no browser credentials", async () => {
  const cookie = await signIn();
  let calls = 0;
  const host = {
    ...env,
    SPEECH: {
      getByName: () => ({
        fetch(url, options) {
          calls++;
          assert.equal(url, "https://speech.internal/audition");
          assert.ok(!options.headers);
          assert.ok(!options.body.includes(cookie));
          return new Response("audio");
        },
      }),
    },
  };
  const render = (id) =>
    voiceSettings(
      request("/render", {
        cookie,
        body: JSON.stringify({
          language: "dothraki",
          voice: "Scribe Basic",
          text: "Hajas!",
          id,
        }),
      }),
      host,
    );
  assert.equal((await render("not-a-model")).status, 400);
  assert.equal((await render("eleven_v4")).status, 400);
  assert.equal((await render("basic")).status, 200);
  assert.equal(calls, 1);
});
