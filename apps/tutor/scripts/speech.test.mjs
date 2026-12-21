import assert from "node:assert/strict";
import { SpeechPool } from "../src/speech-pool.ts";
import {
  portions,
  replyParts,
  speechFrom,
  isSpeaker,
  speakers,
  narrationChunks,
} from "../src/voices.ts";
import { spokenText } from "../src/call-audio.ts";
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

test("reading guides are visible but only the examples and meanings are spoken", () => {
  const text = "Try «صبح بخیر» [sobh bekhayr] for good morning, then «سلام» [salām].";
  const parts = replyParts(text);
  assert.deepEqual(
    parts.filter((p) => p.example).map((p) => p.reading),
    ["sobh bekhayr", "salām"],
  );
  assert.deepEqual(portions(text), [
    { phrase: "Try", example: false },
    { phrase: "صبح بخیر", example: true },
    { phrase: "for good morning, then", example: false },
    { phrase: "سلام", example: true },
  ]);
});

test("recognize older guides without suppressing translations or grammar notes", () => {
  assert.equal(replyParts("«سلام» (salām)")[0].reading, "salām");
  assert.deepEqual(portions("«سلام» (salām) — hello"), [
    { phrase: "سلام", example: true },
    { phrase: "— hello", example: false },
  ]);
  assert.equal(portions("«Salvē»\nHello — a greeting")[1].phrase, "Hello — a greeting");
  assert.equal(replyParts("«صبح بخیر» (sobh bekhayr) means good morning")[0].reading, "sobh bekhayr");
  assert.equal(replyParts("«سلام»\nsalām\nHello")[0].reading, "salām");
  assert.equal(replyParts("«Salvē» (sahl-WAY)")[0].reading, "sahl-WAY");
  assert.equal(replyParts("«سلام»\nTransliteration: salam\nMeaning: hello")[0].reading, "salam");
  for (const note of [
    "(hello)",
    "(singular)",
    "(a well-known greeting)",
    "means hello.",
    "[unfinished",
  ]) {
    assert.equal(portions("«Salvē» " + note)[1].phrase, note);
  }
});

test("seeking starts at the chosen occurrence and continues across voices, skipping guides", () => {
  const parts = replyParts("Again and again say «حال شما» [hāl-e shomā] with me.");
  assert.deepEqual(speechFrom(parts, 0, 10), [
    { phrase: "again say", example: false },
    { phrase: "حال شما", example: true },
    { phrase: "with me.", example: false },
  ]);
  assert.deepEqual(speechFrom(parts, 1, 4), [
    { phrase: "شما", example: true },
    { phrase: "with me.", example: false },
  ]);
  assert.deepEqual(speechFrom(parts, 2, 6), [{ phrase: "me.", example: false }]);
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

test("speech bursts use two separate workers and hand free workers to queued requests in order", async () => {
  const pool = new SpeechPool(2);
  const signal = new AbortController().signal;
  const jobs = [];
  const run = (label) =>
    pool.run(signal, (slot) => new Promise((resolve) => jobs.push({ label, slot, resolve })));
  const first = run("a"),
    second = run("b"),
    third = run("c"),
    fourth = run("d");
  assert.equal(await run("queue full"), undefined);
  assert.deepEqual(
    jobs.map((job) => job.slot),
    ["primary", "overflow"],
  );
  jobs[1].resolve("two");
  assert.equal(await second, "two");
  assert.equal(jobs[2].slot, "overflow");
  jobs[0].resolve("one");
  assert.equal(await first, "one");
  assert.equal(jobs[3].slot, "primary");
  assert.deepEqual(
    jobs.map((job) => job.label),
    ["a", "b", "c", "d"],
  );
  jobs[2].resolve("three");
  jobs[3].resolve("four");
  assert.deepEqual(await Promise.all([third, fourth]), ["three", "four"]);
  assert.equal(await pool.run(signal, async (slot) => slot), "primary");
});

test("speech slots survive cancellation, wait timeouts and inference errors", async () => {
  const pool = new SpeechPool(1, 20);
  const signal = new AbortController().signal;
  const cancel = new AbortController();
  const gate = Promise.withResolvers();
  const first = pool.run(signal, () => gate.promise);
  const second = pool.run(signal, () => gate.promise);
  const queued = pool.run(cancel.signal, () => assert.fail("cancelled job started"));
  cancel.abort();
  assert.equal(await queued, undefined);
  assert.equal(await pool.run(signal, () => assert.fail("expired job started")), undefined);
  gate.resolve();
  await Promise.all([first, second]);
  await assert.rejects(
    pool.run(signal, async () => {
      throw new Error("unavailable");
    }),
    /unavailable/,
  );
  assert.equal(await pool.run(signal, async (slot) => slot), "primary");
});

test("Scribe accepts only known voices and splits large narration requests without truncation", () => {
  for (const name of Object.keys(speakers)) assert.ok(isSpeaker(name));
  for (const bad of [null, "", "toString", "constructor", "unknown", 1])
    assert.equal(isSpeaker(bad), false);
  const text = "Teach me something new. ".repeat(120) + "𐍆".repeat(1200);
  const chunks = narrationChunks(text);
  assert.ok(chunks.every((phrase) => Array.from(phrase).length <= 1000));
  assert.equal(chunks.join("").replaceAll(" ", ""), text.replaceAll(" ", ""));
});
