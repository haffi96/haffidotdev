import assert from "node:assert/strict";
import { portions, spokenText } from "../src/call-audio.ts";
import test from "node:test";
import espeak from "espeak-ng";
import { languages } from "../src/languages.ts";
import { synthesize } from "../src/synthesis.ts";
import { latinTokens, speechSegments } from "../src/neural.ts";

test("Latin macrons preserve the vowel and ligatures expand", () => {
  const vocab = { s: 7, a: 23, l: 0, v: 12, e: 28 };
  assert.deepEqual(latinTokens("Salvē!", vocab), [0, 7, 0, 23, 0, 0, 0, 12, 0, 28, 0]);
  assert.deepEqual(latinTokens("æ", vocab), latinTokens("ae", vocab));
});

test("neural synthesis bounds each segment and preserves words in order", () => {
  const phrase = languages.latin.passage.split(" — ")[1].repeat(6).replaceAll(".", ". ").trim();
  const segments = speechSegments(phrase);
  assert.equal(segments.join(" "), phrase);
  assert.ok(segments.every((text) => text.length <= 90));
  assert.throws(() => speechSegments("a".repeat(91)));
});

for (const [language, { greeting, passage }] of Object.entries(languages)) {
  test(language + " produces voiced WAV clips and a longer slow greeting", async () => {
    const regular = await synthesize(espeak, language, greeting, false);
    const slow = await synthesize(espeak, language, greeting, true);
    const reading = await synthesize(espeak, language, passage.split(" — ")[1], false);
    for (const clip of [regular, slow, reading]) {
      assert.equal(Buffer.from(clip.slice(0, 4)).toString(), "RIFF");
      assert.equal(Buffer.from(clip.slice(8, 12)).toString(), "WAVE");
      const samples = new Int16Array(clip.buffer, clip.byteOffset + 44);
      assert.ok(samples.some((sample) => Math.abs(sample) > 1000));
    }
    assert.ok(slow.length > regular.length);
  });
}

test("Old Norse keeps the double l and long é in the phoneme input", async () => {
  const capture = async ({ arguments: args }) => {
    assert.equal(args.at(-1), "[[h'eIll]] [[h'e:t]]");
    return { FS: { readFile: () => new Uint8Array() } };
  };
  await synthesize(capture, "norse", "Heill hét", false);
});

test("rejects empty and oversized phrases before invoking the engine", async () => {
  for (const phrase of ["", "...", "a".repeat(301)]) {
    await assert.rejects(synthesize(assert.fail, "latin", phrase, false), /short phrase/);
  }
});

test("call audio preserves the order of English and target-language voices", () => {
  assert.deepEqual(portions("Say «سلام», then «صبح بخیر»."), [
    { phrase: "Say", example: false },
    { phrase: "سلام", example: true },
    { phrase: ", then", example: false },
    { phrase: "صبح بخیر", example: true },
  ]);
  assert.deepEqual(portions("«Salvē»!"), [{ phrase: "Salvē", example: true }]);
});

test("call streaming speaks only public text across split UTF-8 and SSE frames", async () => {
  const events = [
    { role: "assistant", reasoning_content: "ignore" },
    { content: "Try " },
    { content: "«Þórr»." },
  ]
    .map((delta) => "data: " + JSON.stringify({ choices: [{ delta }] }) + "\r\n\r\n")
    .join("");
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of new TextEncoder().encode(events + "data: [DONE]\n\n"))
        controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  assert.deepEqual(await Array.fromAsync(spokenText(stream, new AbortController().signal)), [
    "Try ",
    "«Þórr».",
  ]);
});

test("interrupting a call discards the remaining speech", async () => {
  const controller = new AbortController();
  const stream = new Response('data: {"choices":[{"delta":{"content":"late"}}]}\n').body;
  controller.abort();
  assert.deepEqual(await Array.fromAsync(spokenText(stream, controller.signal)), []);
});
