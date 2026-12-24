import { encodeNote, hasVoiceReply, validNote, sampleRate } from "../src/voice-note.ts";
import { processNote, modelInput, userMessage, retryLanguage, audioCues } from "../src/listen.ts";

import assert from "node:assert/strict";
import { SpeechPool } from "../src/speech-pool.ts";
import {
  portions,
  callPhrases,
  replyParts,
  speechFrom,
  speechRanges,
  defaultSpeaker,
  englishSampleFile,
  isKokoroSpeaker,
  kokoroSpeakers,
  kokoroTextLimit,
  isSpeaker,
  speakers,
  narrationChunks,
} from "../src/voices.ts";
import { wordStarts, alignWords } from "../src/word-timing.ts";
import { callSilence, endOfTurnMs, packClip, pauseMs, turnFeedback, unpackClip } from "../src/call-clip.ts";
import { CallInput, callTranscript } from "../src/call-listen.ts";
import { spokenText } from "../src/call-audio.ts";
import { iterateText, withVoice } from "agents/voice";
import { VoiceClient } from "agents/voice/client";
import test from "node:test";
import espeak from "espeak-ng";
import { collectionOf, hasLinguaVoice, isLanguage, languages } from "../src/languages.ts";
import {
  defaultVoices,
  exampleVoices,
  greetingFile,
  isExampleVoice,
  kokoroStyles,
  sampleFile,
} from "../src/example-voices.ts";
import { speechInput, synthesize } from "../src/synthesis.ts";
import { latinTokens, speechSegments, frameStarts, renderPhrase } from "../src/neural.ts";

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

test("fictional lessons have distinct keys and use cloud neural voices", () => {
  for (const language of ["dothraki", "quenya", "chakobsa", "klingon"]) {
    assert.ok(isLanguage(language));
    assert.equal(collectionOf(language), "Fictional");
    assert.equal(hasLinguaVoice(language), false);
    assert.ok(languages[language].scenario);
  }
  for (const language of ["latin", "farsi", "norse"]) {
    assert.equal(collectionOf(language), "Natural");
    assert.equal(hasLinguaVoice(language), true);
  }
  assert.equal(isLanguage("elvish"), false);
  assert.equal(isLanguage("toString"), false);
});

test("lesson voices are self-hosted and limited to models for the selected language", () => {
  for (const language of Object.keys(languages)) {
    assert.equal(isExampleVoice(language, "lingua"), hasLinguaVoice(language));
    const choices = exampleVoices(language).map(([id]) => id);
    assert.equal(defaultVoices[language], "paola");
    assert.deepEqual(choices, [
      "paola",
      ...Object.keys(kokoroStyles),
      ...(hasLinguaVoice(language) ? ["lingua"] : []),
    ]);
    for (const id of choices) assert.ok(isExampleVoice(language, id));
    for (const id of ["eleven_v4", "kokoro-82m", "inworld/tts-2", "../file", "toString", null, 4])
      assert.equal(isExampleVoice(language, id), false);
  }
});

test("Paola and Device greetings stay separate at both speeds", () => {
  for (const language of Object.keys(languages)) {
    for (const slow of [false, true]) {
      const suffix = slow ? "-slow.wav" : ".wav";
      assert.equal(greetingFile(language, "paola", slow), language + "-neural" + suffix);
      assert.equal(
        greetingFile(language, "lingua", slow),
        hasLinguaVoice(language) ? language + "-lingua" + suffix : undefined,
      );
      assert.equal(greetingFile(language, "am_onyx", slow), undefined);
    }
  }
});

test("the language picker puts the default first and gives each voice a distinct preview", () => {
  const files = new Set();
  for (const language of Object.keys(languages)) {
    const choices = exampleVoices(language);
    assert.equal(choices[0][0], defaultVoices[language]);
    assert.equal(choices.length, hasLinguaVoice(language) ? 10 : 9);
    assert.match(choices[0][1].hint, /Default/);
    assert.equal(new Set(choices.map(([, details]) => details.name)).size, choices.length);
    for (const [id, { name, hint }] of choices) {
      assert.ok(name && hint);
      assert.equal(isSpeaker(id), false);
      const file = sampleFile(language, id);
      assert.equal(files.has(file), false);
      files.add(file);
    }
  }
  assert.equal(files.size, 66);
});

test("Klingon preserves q/Q, apostrophes and multiletter consonants in eSpeak", () => {
  const input = (text) => speechInput("klingon", text);
  assert.equal(input("qQ"), "\uf8df\uf8e0");
  assert.equal(input("tlhIngan"), "\uf8e4\uf8d7\uf8dc\uf8d0\uf8db");
  assert.equal(input("yI’el"), input("yI'el"));
  assert.notEqual(input("yI'el"), input("yIel"));
});

test("Dothraki stress counts digraphs as single consonants", () => {
  const input = (text) => speechInput("dothraki", text);
  assert.equal(input("arakh"), "[[ar'ax]]");
  assert.equal(input("Dothraki"), "[[d'oTRaki]]");
  assert.equal(input("zhavvorsa"), "[[Zavv'oRsa]]");
  assert.equal(input("M’ath"), input("M'ath"));
});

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

test("wasmOptions propagates WebAssembly instantiation errors instead of hanging", async () => {
  const { wasmOptions } = await import("../src/synthesis.ts");
  const badModule = await WebAssembly.compile(
    new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
  );
  let caught;
  const opts = wasmOptions(badModule, (err) => (caught = err));
  // Passing a non-object imports table forces WebAssembly.instantiate to reject.
  opts.instantiateWasm(null, () => {});
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(caught instanceof Error);
});

test("call recognition keeps the beginning of a phrase and isolates consecutive turns", async () => {
  const input = new CallInput();
  let start, closed = false;
  const frames = [];
  const provider = {
    createSession(options) {
      start = options.onSpeechStart;
      return { feed: (chunk) => frames.push(chunk), close: () => { closed = true; } };
    },
  };
  const session = input.wrap(provider).createSession();
  const frame = (n) => new Int16Array(sampleRate).fill(n).buffer;
  for (let i = 0; i < 5; i++) session.feed(frame(i));
  start();
  session.feed(frame(5));
  session.feed(callSilence("mute"));
  const wav = input.take();
  assert.ok(validNote(wav));
  assert.equal(new Int16Array(wav.buffer, 44)[0], 2);
  assert.equal(new Int16Array(wav.buffer, 44)[3 * sampleRate], 5);
  assert.equal(frames.length, 7);
  assert.equal(input.take(), undefined);
  start();
  for (let i = 0; i < 30; i++) session.feed(frame(i));
  assert.equal(input.take(), undefined);
  session.feed(frame(8));
  assert.equal(input.take().length, 44 + sampleRate * 2);
  session.feed(frame(9));
  session.close();
  assert.ok(closed);
  assert.equal(input.take(), undefined);
});

test("calls recover short phrases, preserve English requests and fall back on uncertain scripts", async () => {
  const wav = encodeNote(new Float32Array(sampleRate));
  const listen = (language, code, text, focused, fallback) =>
    callTranscript({
      async run(model, options) {
        assert.equal(model, "@cf/openai/whisper-large-v3-turbo");
        assert.equal(options.task, "transcribe");
        return options.language
          ? { text: focused }
          : { text, transcription_info: { language: code } };
      },
    }, language, wav, fallback);
  assert.equal(await listen("farsi", "fr", "Salam.", "سلام", "Salom."), "سلام");
  assert.equal(await listen("farsi", "en", "Move on.", "موو", "Move on"), "Move on.");
  assert.equal(await listen("latin", "ru", "Шалва.", "Salve", "Shall"), "Salve");
  assert.equal(await listen("latin", "ru", "Шалва.", "", "Shall"), "Shall");
  assert.equal(await listen("norse", "is", "Heill", "", "Hail"), "Heill");
  const offline = { async run() { throw new Error("unavailable"); } };
  assert.equal(await callTranscript(offline, "quenya", wav, "Aiya"), "Aiya");
  // Fictional lessons use English mic input and skip the extra Whisper pass when Flux has text.
  let called = false;
  const spy = { async run() { called = true; return { text: "unused" }; } };
  assert.equal(await callTranscript(spy, "klingon", wav, "Teach me a greeting"), "Teach me a greeting");
  assert.equal(called, false);
});

test("muting supplies a full Flux turn boundary without any microphone samples", () => {
  const silence = new Int16Array(callSilence("mute"));
  assert.ok(silence.length / 16 > endOfTurnMs);
  assert.ok(silence.every((sample) => sample === 0));
  const keepalive = new Int16Array(callSilence("keepalive"));
  assert.equal(keepalive.length / 16, 80);
  assert.ok(keepalive.every((sample) => sample === 0));
});

test("call captions travel with their own audio and preserve silent readings", () => {
  const caption = { phrase: "سلام", reading: "salām", example: true };
  const audio = new Uint8Array([0, 255, 0, 128, 32]).buffer;
  const packet = packClip(caption, audio);
  assert.deepEqual(unpackClip(packet), { caption, audio });
  assert.deepEqual(callPhrases("«سلام» [salām]. Your turn.", "farsi"), [
    caption,
    { phrase: "Your turn.", example: false, reading: undefined },
  ]);
});

test("calls leave more time around an example than between English sentences", () => {
  const english = { phrase: "Listen.", example: false };
  const example = { phrase: "Salvē", example: true };
  assert.ok(pauseMs(english, english) < pauseMs(english, example));
  assert.ok(pauseMs(english, example) >= 600);
  assert.ok(pauseMs(example, english) >= 900);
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

test("Persian hints keep the English gloss and silence only the phonetic spelling", () => {
  const text =
    'Watch for «یکدیگرند» — yek digar-and, "are of one another." Look for «دگر» (digar, other) in the second line.';
  const parts = replyParts(text, "farsi");
  assert.deepEqual(
    parts.filter((p) => p.example).map((p) => p.reading),
    ["yek digar-and", "digar"],
  );
  assert.deepEqual(
    speechFrom(parts).map((p) => p.phrase),
    ["Watch for", "یکدیگرند", '— "are of one another." Look for', "دگر", "(other) in the second line."],
  );
  assert.equal(replyParts("«سلام» (hello, hi)", "farsi")[0].reading, undefined);
  assert.equal(replyParts("«تو» (informal, singular)", "farsi")[0].reading, undefined);
});

test("a Persian stanza plays one line at a time before returning to the English voice", () => {
  const lines = [
    "بنی آدم اعضای یکدیگرند",
    "که در آفرینش ز یک گوهرند",
    "چو عضوی به‌درد آورد روزگار",
    "دگر عضوها را نماند قرار",
  ];
  for (const stanza of [lines.join("\n"), "«" + lines.join("\n") + "»"]) {
    const parts = replyParts("The passage:\n\n" + stanza + "\n\nTake your time.", "farsi");
    assert.deepEqual(speechFrom(parts), [
      { phrase: "The passage:", example: false },
      ...lines.map((phrase) => ({ phrase, example: true })),
      { phrase: "Take your time.", example: false },
    ]);
    const offset = parts[1].phrase.indexOf("آفرینش");
    const ranges = speechRanges(parts, 1, offset);
    assert.equal(ranges[0].phrase, "آفرینش ز یک گوهرند");
    assert.equal(ranges[0].start, offset);
    assert.equal(ranges[1].start, parts[1].phrase.indexOf("چو"));
  }
});

test("long repeated passages keep distinct word offsets within the speech limit", () => {
  const text = "سلام ".repeat(160).trim();
  const parts = replyParts("«" + text + "»", "farsi");
  const clips = speechRanges(parts);
  assert.ok(clips.every((c) => c.example && c.phrase.length <= 300));
  assert.equal(clips.map((c) => c.phrase).join(" "), text);
  assert.equal(clips[1].start, clips[0].phrase.length + 1);
});

test("standalone Farsi readings never enter narration or word highlighting", () => {
  const verse = "Beni Ādam aʿzā-ye yek peykar-and\nĀfarīnash az yek ʿonsor va gohar-and";
  const fragment = "chu nā-hā-ye hasti be-gej mord...";
  const reply =
    fragment + " actually, let me give it to you properly:\n\n" + verse + "\n\nTake your time.";
  const parts = replyParts(reply, "farsi");
  assert.deepEqual(
    parts.filter((p) => p.silent).map((p) => p.phrase),
    [fragment, verse],
  );
  assert.deepEqual(
    speechFrom(parts).map((p) => p.phrase),
    ["actually, let me give it to you properly:", "Take your time."],
  );
  assert.deepEqual(portions("«بنی آدم»\n[" + verse + "] means children of Adam.", "farsi"), [
    { phrase: "بنی آدم", example: true },
    { phrase: "means children of Adam.", example: false },
  ]);
  assert.deepEqual(portions("[salam]\n[sobh bekhayr]", "farsi"), []);
  assert.equal(portions("The poem is by Saʿdī.", "farsi")[0].phrase, "The poem is by Saʿdī.");
  assert.equal(portions("Rōma est in Italiā.", "latin").length, 1);
});

test("neural word starts follow token durations and joined clip sample offsets", async () => {
  const frames = Float32Array.of(1, 2, 3, 1, 1, 3, 1);
  assert.deepEqual(frameStarts([1, 0, 3, 0, 4, 0, 2], 3, frames, 12 * 256), [0, 7 * 256]);
  assert.equal(frameStarts([1, 0], 3, frames, 12 * 256), undefined);
  const { pcm, starts } = await renderPhrase("abc ".repeat(23), false, async () => ({
    samples: new Float32Array(22050),
    starts: [0, 11025],
  }));
  assert.equal(pcm.length, 44100);
  assert.deepEqual(starts, [0, 0.5, 1, 1.5]);
});

test("English alignment preserves repeats and interpolates gaps without shifting later words", () => {
  const heard = ["Here's", "a", "tip", "um", "try", "try", "again"].map((word, i) => ({
    word,
    start: i / 2,
    end: (i + 1) / 2,
  }));
  assert.deepEqual(alignWords("Here’s a tip. Try, try again!", heard), [0, 0.5, 1, 2, 2.5, 3]);
  assert.deepEqual(alignWords("Here's a tip, try this try again", heard), [0, 0.5, 1, 2, 2.25, 2.5, 3]);
  assert.equal(alignWords("A wholly different sentence", heard), undefined);
  assert.equal(alignWords("Empty", []), undefined);
});

test("word highlights follow voiced audio, skipping silence and resetting for each clip", () => {
  const samples = new Float32Array(1600);
  samples.fill(0.5, 150, 550);
  samples.fill(0.5, 1050, 1450);
  assert.deepEqual(wordStarts(samples, 1000, ["one", "two"]), [0.15, 1.05]);
  assert.deepEqual(wordStarts(samples, 1000, ["سلام"]), [0]);
  assert.deepEqual(wordStarts(samples, 1000, []), []);
  const starts = wordStarts(samples, 1000, ["first", "another", "third", "last"]);
  assert.ok(starts.every((t, i) => !i || t > starts[i - 1]));
  assert.ok(starts.every((t) => t < 0.55 || t >= 1.05));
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
  const parts = spokenText(stream, new AbortController().signal);
  assert.deepEqual(await Array.fromAsync(iterateText(parts)), ["Try ", "«Þórr»."]);
});

test("Cloudflare voice reports incomplete replies and distinguishes silence from immediate playback", async () => {
  // Exercise the installed SDK on both ends without a microphone, network or paid inference.
  const transport = { connect() {}, disconnect() {} };
  const client = new VoiceClient({ agent: "call", transport });
  client.connect();
  const connection = {
    id: "test",
    send(data) {
      if (typeof data === "string") transport.onmessage(data);
    },
  };
  let input, response, audio;
  const started = Promise.withResolvers();
  class TestCall extends withVoice(class {}) {
    keepAlive() { return () => {}; }
    saveMessage() {}
    getConversationHistory() { return []; }
    onCallStart() { started.resolve(); }
    transcriber = {
      createSession(options) {
        input = options;
        return { feed() {}, close() {} };
      },
    };
    tts = { synthesize: async () => audio };
    async onTurn(_, { signal }) { return spokenText(response.body, signal); }
  }
  const call = new TestCall();
  call.onConnect(connection);
  call.onMessage(connection, JSON.stringify({ type: "start_call" }));
  await started.promise;
  async function turn(finish_reason, content = "Salvē!") {
    const choices = [{ delta: { content }, finish_reason }];
    response = new Response("data: " + JSON.stringify({ choices }) + "\n\ndata: [DONE]\n\n");
    const result = Promise.withResolvers();
    client.addEventListener("turnmetrics", result.resolve);
    input.onUtterance("Hello");
    const metrics = await result.promise;
    client.removeEventListener("turnmetrics", result.resolve);
    return metrics;
  }
  const silent = await turn("stop");
  assert.equal(silent.outcome, "completed");
  assert.deepEqual(turnFeedback(silent, client.transcript.at(-1)), {
    notice: "Audio unavailable",
    caption: "Salvē!",
  });
  audio = new ArrayBuffer(8);
  const spoken = await turn("stop");
  assert.ok(spoken.finalInputToFirstAudioMs >= 0);
  assert.deepEqual(turnFeedback(spoken, client.transcript.at(-1)), { notice: "" });
  assert.equal(turnFeedback({ ...spoken, finalInputToFirstAudioMs: 0 }).notice, "");
  assert.equal(turnFeedback({ ...spoken, outcome: "aborted" }), undefined);
  assert.equal(turnFeedback(await turn("length")).notice, "Reply cut short");
  assert.equal((await turn("content_filter", "")).outcome, "content_filtered");
  assert.equal((await turn("stop", "")).outcome, "no_output");
  call.onClose(connection);
  client.disconnect();
});

test("a Workers AI stream error never sends the provider response to the voice client", async () => {
  const stream = new Response('data: {"error":{"message":"private details"}}\n\n').body;
  const parts = spokenText(stream, new AbortController().signal);
  await assert.rejects(Array.fromAsync(iterateText(parts)), { message: "Tutor response failed" });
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

test("the English picker keeps the seven native Kokoro voices separate from lesson styles", () => {
  const english = Object.keys(kokoroSpeakers);
  assert.equal(defaultSpeaker, "fable");
  assert.deepEqual(Object.keys(speakers).filter(isKokoroSpeaker), english);
  assert.deepEqual(english, ["fable", "isabella", "heart", "emma", "george", "onyx", "fenrir"]);
  for (const id of english) {
    assert.equal(kokoroStyles[kokoroSpeakers[id].style], speakers[id].name);
    assert.match(kokoroSpeakers[id].style, /^[ab][fm]_/);
    assert.equal(englishSampleFile(id), "sample-english-" + id + ".wav");
    assert.equal(isExampleVoice("latin", id), false);
  }
  for (const id of ["luna", "af_heart", "if_sara", "toString", null]) assert.equal(isKokoroSpeaker(id), false);
});

test("Kokoro narration preserves seeking, sentence breaks and lesson voices in chat and calls", () => {
  const text = "One short sentence. " + "Speak clearly. ".repeat(19) + "𐍆".repeat(170);
  const parts = [{ phrase: text, example: false }];
  const ranges = speechRanges(parts, 0, 4, "heart");
  for (const { start, phrase } of ranges) {
    assert.ok(Array.from(phrase).length <= kokoroTextLimit);
    assert.equal(text.slice(start, start + phrase.length), phrase);
  }
  assert.match(ranges[0].phrase, /clearly\.$/);
  assert.equal(ranges.map((p) => p.phrase).join("").replaceAll(" ", ""), text.slice(4).replaceAll(" ", ""));
  const example = "Ave ".repeat(55).trim();
  const calls = callPhrases(text + " «" + example + "»", "latin", "emma");
  assert.equal(calls.at(-1).phrase, example);
  assert.ok(calls.at(-1).example);
  assert.ok(calls.slice(0, -1).every((c) => Array.from(c.phrase).length <= kokoroTextLimit));
  assert.equal(narrationChunks(text, "luna").length, 1);
});

test("Kokoro uses English phonemes with punctuation and regional accents", async () => {
  const { englishPhones } = await import("../playground/local.mjs");
  const us = await englishPhones("Hello, how are you?", "heart");
  const uk = await englishPhones("Hello, how are you?", "emma");
  assert.match(us, /oʊ, .*\?$/);
  assert.match(uk, /əʊ, .*\?$/);
  const multi = await englishPhones("Wait, listen carefully: try again!", "heart");
  assert.match(multi, /, .*: .*!$/);
  await assert.rejects(englishPhones("Hi!", "luna"));
  await assert.rejects(englishPhones("a".repeat(kokoroTextLimit + 1), "heart"));
});

test("Lingua accepts only known voices and splits large narration requests without truncation", () => {
  for (const name of Object.keys(speakers)) assert.ok(isSpeaker(name));
  for (const bad of [null, "", "toString", "constructor", "unknown", 1])
    assert.equal(isSpeaker(bad), false);
  const text = "Teach me something new. ".repeat(120) + "𐍆".repeat(1200);
  const chunks = narrationChunks(text);
  assert.ok(chunks.every((phrase) => Array.from(phrase).length <= 1000));
  assert.equal(chunks.join("").replaceAll(" ", ""), text.replaceAll(" ", ""));
});

test("chat voice notes use bounded mono PCM and reject malformed recordings", () => {
  const data = encodeNote(new Float32Array([0.5, -1, 0]));
  assert.equal(validNote(data), true);
  assert.equal(validNote(data.slice(0, -2)), false);
  assert.equal(validNote(encodeNote(new Float32Array())), false);
  assert.equal(encodeNote(new Float32Array(91 * sampleRate)).length, 44 + 90 * sampleRate * 2);
  data[24] = 0;
  assert.equal(validNote(data), false);
});

test("automatic speech detection uses the lesson to resolve ambiguous clips", () => {
  assert.equal(retryLanguage("farsi", "fr", 0.39, 0.1), "fa");
  assert.equal(retryLanguage("farsi", "en", 0.41, 0.1), "fa");
  assert.equal(retryLanguage("farsi", "en", 0.96), undefined);
  assert.equal(retryLanguage("farsi", "fa", 0.96), undefined);
  assert.equal(retryLanguage("latin", "it", 0.4), "la");
  assert.equal(retryLanguage("norse", "is", 0.5), undefined);
  assert.equal(audioCues({ rushed: { noul: 0.5 } }), audioCues());
});

test("audio goes to both models and the tutor gets a spoken turn separate from the caption", async () => {
  const wav = encodeNote(new Float32Array(sampleRate));
  const id = crypto.randomUUID();
  const makeRequest = (spoken, noteId = id) => {
    const body = new FormData();
    body.set("id", noteId);
    body.set("caption", "How was my greeting?");
    body.set("audio", new Blob([wav], { type: "audio/wav" }), "note.wav");
    body.set("spoken", spoken);
    return new Request("https://example.test", { method: "POST", body });
  };
  const calls = [];
  const ai = { async run(model, input) {
    if (model === "@cf/cloudflare/clef-omni") {
      assert.equal(input.audio[0], "data:audio/wav;base64," + Buffer.from(wav).toString("base64"));
      return { answers: { rushed: { noul: 0.95 } } };
    }
    calls.push(input.language);
    return input.language === "fa" ? { text: "سلام" } : {
      text: "Salam.", transcription_info: { language: "fr", language_probability: 0.38 }
    };
  } };
  const turn = await processNote(ai, makeRequest("auto"), "farsi", "Farsi");
  assert.deepEqual(calls, [undefined, "fa"]);
  assert.ok(turn.startsWith("[Lingua voice note] "));
  const message = userMessage(turn);
  assert.equal(message.voice.id, id);
  assert.equal(message.voice.transcript, "سلام");
  assert.equal(message.voice.seconds, 1);
  assert.equal(message.text, "How was my greeting?");
  assert.match(modelInput(turn), /Voice message.*rushed/);
  assert.match(modelInput(turn), /سلام/);
  assert(!modelInput(turn).includes(message.voice.id));
  assert.equal(modelInput("ordinary text"), "ordinary text");
  calls.length = 0;
  await processNote(ai, makeRequest("en"), "farsi", "Farsi");
  assert.deepEqual(calls, ["en"]);
  assert.equal(await processNote(ai, makeRequest("la"), "farsi", "Farsi"), undefined);
  assert.equal(await processNote(ai, makeRequest("en", "../bad"), "farsi", "Farsi"), undefined);
});

test("recover only a reply to the same voice message, even after later turns", () => {
  const voice = { role: "user", text: "", voice: { id: crypto.randomUUID(), transcript: "سلام", seconds: 1 } };
  const typed = { role: "user", text: "Hello" };
  const reply = { role: "assistant", text: "Welcome" };
  assert.equal(hasVoiceReply([typed, reply, voice], voice.voice.id), false);
  assert.equal(hasVoiceReply([voice, typed, reply], voice.voice.id), false);
  assert.equal(hasVoiceReply([voice, reply], crypto.randomUUID()), false);
  assert.equal(hasVoiceReply([voice, reply, typed, reply], voice.voice.id), true);
});

test("Chakobsa uses the same reviewed readings for examples and voice comparisons", async () => {
  const { expressions, chakobsaIPA } = await import("../src/chakobsa.ts");
  const { pronunciation } = await import("../playground/local.mjs");
  const { prompts } = await import("../src/prompts.ts");
  assert.equal(Object.keys(expressions).length, 20);
  for (const [phrase, ipa] of Object.entries(expressions)) {
    assert.ok(prompts.chakobsa.includes(phrase));
    assert.equal(await pronunciation("chakobsa", phrase.toUpperCase() + "!"), ipa);
  }
  assert.equal(chakobsaIPA("Fadilii rush. Fadilii ruk."), "ˈfadiliː ˈɾuʃ ˈfadiliː ˈɾuk");
  assert.equal(chakobsaIPA("Qaa’ith sshuu"), "ˈqaːʔiθ ˈʃʃuː");
  assert.equal(speechInput("chakobsa", "[[Sa]] fadla!"), "[[sa]] [['fadla]]");
  assert.equal(speechInput("chakobsa", "Chivrassha"), "[[tSiv'raSSa]]");
});

test("practice accepts only a known expression and distinguishes the two forms of thanks", async () => {
  const { practiceTarget, matchExpression } = await import("../src/practice.ts");
  const { expressions } = await import("../src/chakobsa.ts");
  assert.equal(practiceTarget("  TULI   Che? "), "Tuli che");
  assert.equal(practiceTarget("Please say Sa fadla"), undefined);
  for (const [text, ipa] of Object.entries(expressions))
    assert.equal(matchExpression(ipa.replace(/[ˈ ]/g, "")), text);
  assert.equal(matchExpression("vadeleruʃ"), "Fadilii rush");
  assert.equal(matchExpression("fadiliruːk"), "Fadilii ruk");
  assert.equal(matchExpression("dʒesi"), null); // tie
  assert.equal(matchExpression("obi"), null); // weak match
  assert.equal(matchExpression("haɪaɪmlɪŋɡiːə"), null);
  assert.equal(matchExpression(""), null);
});

test("practice rejects silence and invalid WAVs, trims, normalizes and decodes CTC", async () => {
  const { practiceSamples, decodePhones } = await import("../src/practice.ts");
  const samples = new Float32Array(sampleRate * 6);
  assert.equal(practiceSamples(encodeNote(samples)), undefined);
  assert.equal(practiceSamples(new Uint8Array(100)), undefined);
  assert.equal(practiceSamples(encodeNote(new Float32Array(sampleRate * 7))), undefined);
  samples.fill(0.3, sampleRate * 3, sampleRate * 4);
  const input = practiceSamples(encodeNote(samples));
  assert.equal(input.length, 1.8 * sampleRate);
  assert.ok(Math.abs(input.reduce((sum, x) => sum + x, 0) / input.length) < 0.001);
  const logits = new Float32Array([0, 1, 0, 1, 1, 0, 0, 1]);
  assert.equal(decodePhones(logits, 2, ["", "a"]), "aa");
});
