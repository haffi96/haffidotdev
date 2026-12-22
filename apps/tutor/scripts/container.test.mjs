import assert from "node:assert/strict";
import test from "node:test";
import { englishSampleFile, kokoroSpeakers, kokoroTextLimit } from "../src/voices.ts";
import { hasLinguaVoice, languages } from "../src/languages.ts";

// Opt in explicitly to paid live synthesis. No test accesses lesson history.
const live = process.env.TUTOR_LIVE === "1";
const origin = live ? "https://lingua.haffi.dev" : "http://localhost:8787";
const headers = {
  Origin: origin,
  "Content-Type": "application/json",
};
function request(input, overrides) {
  return fetch(origin + "/speak", {
    method: "POST",
    signal: AbortSignal.timeout(60000),
    headers: { ...headers, ...overrides },
    body: JSON.stringify(input),
  });
}

test("Lingua opens without sign-in and assigns separate anonymous cookies", async () => {
  async function open() {
    const response = await fetch(origin);
    assert.equal(response.status, 200);
    assert.equal(response.headers.has("WWW-Authenticate"), false);
    const cookie = response.headers.get("Set-Cookie");
    assert.match(cookie, /^__Host-lingua=[a-f0-9-]+;/);
    assert.match(cookie, /Secure; HttpOnly; SameSite=Lax/);
    await response.body.cancel();
    return cookie.split(";")[0];
  }
  const first = await open();
  assert.notEqual(first, await open());
  const reload = await fetch(origin, { headers: { Cookie: first } });
  assert.equal(reload.headers.has("Set-Cookie"), false);
  await reload.body.cancel();
  const missing = await fetch(origin + "/lesson/latin", { method: "POST", headers, body: "Hello" });
  assert.equal(missing.status, 400);
});

test("Lingua serves the Quill icons and wordmark", async () => {
  const page = await (await fetch(origin)).text();
  assert.match(page, /<title>Lingua · /);
  assert.match(page, /<div id="app"><\/div>/);
  for (const asset of ["icon.svg", "lingua.svg", "apple-touch-icon.png"]) {
    const response = await fetch(origin + "/" + asset);
    assert.equal(response.status, 200);
    const expected = asset.endsWith("png") ? "image/png" : "image/svg+xml";
    assert.ok(response.headers.get("Content-Type")?.startsWith(expected));
    await response.body.cancel();
  }
});

test("speech requests require same origin and a bounded phrase", async () => {
  const input = { language: "latin", phrase: "Salvē", slow: false };
  assert.equal((await request(input, { Origin: "https://example.com" })).status, 403);
  for (const invalid of [
    { language: "other" },
    { slow: "false" },
    { voice: "eleven_v4" },
    { language: "klingon", voice: "lingua" },
    { voice: "../model" },
    { phrase: "..." },
    { phrase: "a".repeat(301) },
  ])
    assert.equal((await request({ ...input, ...invalid })).status, 400);
});

for (const [language, { passage }] of Object.entries(languages)) {
  test(language + " container generates normal and slow speech", async () => {
    let length = 0;
    for (const slow of [false, true]) {
      const response = await request({ language, phrase: passage.split(" — ")[1], slow });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Content-Type"), "audio/wav");
      assert.match(response.headers.get("Cache-Control"), /no-store/);
      const wav = Buffer.from(await response.arrayBuffer());
      assert.equal(wav.toString("ascii", 0, 4), "RIFF");
      assert.equal(wav.readUInt32LE(24), 22050);
      assert.equal(response.headers.get("X-Word-Starts"), null);
      assert.ok(
        new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2).some((x) => x > 1000),
      );
      assert.ok(wav.length > length);
      length = wav.length;
    }
  });
}

test("a lesson can switch between Piper and Kokoro voices", async () => {
  const clips = new Set();
  for (const voice of ["paola", "am_fenrir", "af_heart"]) {
    const response = await request({ language: "dothraki", phrase: "Hajas!", slow: false, voice });
    assert.equal(response.status, 200);
    const wav = Buffer.from(await response.arrayBuffer());
    assert.equal(wav.readUInt32LE(24), voice === "paola" ? 22050 : 24000);
    clips.add(wav.toString("base64"));
  }
  assert.equal(clips.size, 3);
});

test("a burst of simultaneous speech requests returns distinct playable clips", async () => {
  const requests = [
    ...Object.keys(languages)
      .filter(hasLinguaVoice)
      .map((language) => ({
        language,
        phrase: languages[language].passage.split(" — ")[1],
        voice: "lingua",
      })),
    ...["Salvē", "Grātiās tibi agō", "Quid agis"].map((phrase) => ({ language: "latin", phrase })),
  ];
  const clips = await Promise.all(
    requests.map(async (input) => {
      const response = await request({ ...input, slow: false });
      assert.equal(response.status, 200);
      const wav = Buffer.from(await response.arrayBuffer());
      assert.equal(wav.toString("ascii", 0, 4), "RIFF");
      assert.equal(wav.readUInt32LE(24), 22050);
      assert.ok(wav.byteLength > 1000);
      if (input.voice === "lingua") {
        const starts = JSON.parse(response.headers.get("X-Word-Starts"));
        assert.equal(starts.length, input.phrase.split(/\s+/).length);
        assert.equal(starts[0], 0);
        assert.ok(
          starts.every((time, i) => (!i || time > starts[i - 1]) && time < (wav.length - 44) / 44100),
        );
      }
      return wav.toString("base64");
    }),
  );
  assert.equal(new Set(clips).size, clips.length);
});

test("narration requires a browser cookie, matching origin, known speaker and bounded text", async () => {
  const page = await fetch(origin);
  const cookie = page.headers.get("set-cookie").split(";")[0];
  await page.body.cancel();
  const narrate = (input, overrides) =>
    fetch(origin + "/narrate", {
      method: "POST",
      headers: { ...headers, Cookie: cookie, ...overrides },
      body: JSON.stringify({ speaker: "luna", text: "Hello", ...input }),
    });
  assert.equal((await narrate({}, { Origin: "https://example.org" })).status, 403);
  assert.equal((await narrate({}, { Cookie: "" })).status, 400);
  assert.equal((await narrate({})).status, 403);
  assert.equal((await narrate({ speaker: "unknown" })).status, 400);
  assert.equal((await narrate({ speaker: "af_heart" })).status, 400);
  assert.equal((await narrate({ speaker: "heart", text: "a".repeat(kokoroTextLimit + 1) })).status, 400);
  assert.equal((await narrate({ text: "x".repeat(1001) })).status, 400);
});

test("English Kokoro previews and fresh narration are playable 24 kHz WAVs", async () => {
  const page = await fetch(origin);
  const cookie = page.headers.get("set-cookie").split(";")[0];
  await page.body.cancel();
  const previews = new Set();
  for (const speaker of Object.keys(kokoroSpeakers)) {
    const sample = await fetch(origin + "/speech/" + englishSampleFile(speaker));
    assert.equal(sample.status, 200);
    const wav = Buffer.from(await sample.arrayBuffer());
    assert.equal(wav.readUInt32LE(24), 24000);
    previews.add(wav.toString("base64"));
  }
  assert.equal(previews.size, Object.keys(kokoroSpeakers).length);
  const response = await fetch(origin + "/narrate", {
    method: "POST", headers: { ...headers, Cookie: cookie }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ speaker: "fable", text: "We can start with a greeting.", timing: true }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "audio/wav");
  const wav = Buffer.from(await response.arrayBuffer());
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.ok(wav.length > 1000 && !previews.has(wav.toString("base64")));
});
