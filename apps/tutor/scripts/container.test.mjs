import assert from "node:assert/strict";
import test from "node:test";
import { languages } from "../src/languages.ts";

// Opt in explicitly to paid live synthesis. No test accesses lesson history.
const live = process.env.TUTOR_LIVE === "1";
const origin = live ? "https://scribe.haffi.dev" : "http://localhost:8787";
const password = live ? process.env.TUTOR_LIVE_PASSWORD : process.env.TUTOR_PASSWORD;
assert.ok(password, "Set the tutor password for the selected environment");
const headers = {
  Authorization: "Basic " + btoa("student:" + password),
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

test("speech requests require authentication, same origin and a bounded phrase", async () => {
  const input = { language: "latin", phrase: "Salvē", slow: false };
  assert.equal((await request(input, { Authorization: "" })).status, 401);
  assert.equal((await request(input, { Origin: "https://example.com" })).status, 403);
  for (const invalid of [
    { language: "other" },
    { slow: "false" },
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
      assert.ok(
        new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2).some((x) => x > 1000),
      );
      assert.ok(wav.length > length);
      length = wav.length;
    }
  });
}
