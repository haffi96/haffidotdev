import test from "node:test";
import assert from "node:assert/strict";
import { voiceSettings } from "../src/voice-settings.ts";

const origin = "https://lingua.example";
const password = "example-test-code-that-is-long-enough";
const env = {
  VOICE_LAB_PASSWORD: password,
  ASSETS: { fetch: async () => new Response('<html data-access="public">') },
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
  const reply = await voiceSettings(
    request("/login", { body: new URLSearchParams({ password }) }),
    env,
  );
  assert.equal(reply.status, 303);
  const header = reply.headers.get("Set-Cookie");
  assert.match(
    header,
    /^__Host-lingua-voices=.*; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=28800/,
  );
  assert.ok(!header.includes(password));
  return header.split(";")[0];
}

test("free settings work without a secret, while paid access requires HTTPS and a strong secret", async () => {
  for (const secret of [undefined, "short", password]) {
    const config = { ...env, VOICE_LAB_PASSWORD: secret };
    const page = await voiceSettings(request(""), config);
    assert.equal(page.status, 200);
    assert.match(await page.text(), secret === password ? /locked/ : /public/);
    const models = await (await voiceSettings(request("/models"), config)).json();
    assert.ok(models.every((m) => m.provider === "Local"));
    assert.deepEqual(
      models.map((m) => m.id),
      ["basic", "kokoro", "paola", "norse", "farsi", "latin"],
    );
    const styles = models.find((m) => m.id === "kokoro").voices;
    assert.ok(styles.includes("bm_fable") && styles.includes("bf_isabella"));
    assert.equal((await voiceSettings(request("/voices", { body: "{}" }), config)).status, 403);
    if (secret !== password) {
      const login = request("/login", { body: new URLSearchParams({ password: secret }) });
      assert.equal((await voiceSettings(login, config)).status, 403);
    }
  }
  const insecure = "http://lingua.example";
  assert.equal(
    (
      await voiceSettings(
        request("/login", {
          body: new URLSearchParams({ password }),
          source: insecure,
          host: insecure,
        }),
        env,
      )
    ).status,
    403,
  );
  const wrong = await voiceSettings(
    request("/login", {
      body: new URLSearchParams({ password: "wrong" }),
    }),
    env,
  );
  assert.equal(wrong.status, 403);
  assert.ok(!wrong.headers.has("Set-Cookie"));
});

test("direct requests cannot generate paid audio without a session", async () => {
  const config = { ...env, OPENCODE_API_KEY: "test", ELEVENLABS_API_KEY: "test" };
  for (const id of ["inworld/tts-2", "gemini-3.8-flash-tts", "eleven_v4"]) {
    const body = JSON.stringify({ id, language: "latin", text: "Salve", voice: "Hades" });
    assert.equal((await voiceSettings(request("/render", { body }), config)).status, 400);
  }
});

test("the session is time limited, host bound, tamper resistant and cleared on sign out", async (t) => {
  const cookie = await signIn();
  const get = async (opts) => {
    const response = await voiceSettings(request("/models", { cookie, ...opts }), env);
    return (await response.json()).some((m) => m.provider !== "Local");
  };
  assert.match(await (await voiceSettings(request("", { cookie }), env)).text(), /owner/);
  assert.ok(await get());
  assert.ok(!(await get({ host: "https://other.example" })));
  assert.ok(!(await get({ cookie: cookie.replace(/=\d+\./, "=9999999999.") })));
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
  assert.ok(!(await get()));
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
  const render = (id, cookie = "") =>
    voiceSettings(
      request("/render", {
        cookie,
        body: JSON.stringify({
          language: "dothraki",
          voice: "Lingua Basic",
          text: "Hajas!",
          id,
        }),
      }),
      host,
    );
  assert.equal((await render("not-a-model")).status, 400);
  assert.equal((await render("eleven_v4")).status, 400);
  assert.equal((await render("basic")).status, 200);
  assert.equal((await render("basic", cookie)).status, 200);
  assert.equal(calls, 2);
});
