import { createSignal } from "solid-js";
import { stopRecordingPlayback } from "./recordings";
import {
  defaultSpeaker, englishSample, englishSampleFile, isKokoroSpeaker, isSpeaker, kokoroSpeakers,
  speakers, type Speaker,
} from "../voices";
import { wordStarts } from "../word-timing";
import {
  defaultVoices, greetingFile, isExampleVoice, sampleFile, type ExampleVoice,
} from "../example-voices";
import { hasLinguaVoice, type Language, languages } from "../languages";
import { type Engine, synthesize } from "../synthesis";
import { setStatus, view } from "./view";
import { store, stored } from "./ui";

// Identifies the control that owns the current audio. Compared by reference.
export type Source = { kind: "phrase" | "example" | "reading" | "sample"; id?: string };
export type EngineMode = "cloud" | "device" | "basic";

const [playing, setPlaying] = createSignal<{ source: Source; state: "loading" | "playing" }>();
const [reader, setReader] = createSignal<{ state: "loading" | "playing" | "paused"; message: string }>();
const [slow, setSlow] = createSignal(false);
const [mode, setMode] = createSignal<EngineMode>("cloud");
const [example, setExample] = createSignal<ExampleVoice>(defaultVoices.norse);
const [speaker, setSpeaker] = createSignal<Speaker>(defaultSpeaker);
const [sampleStatus, setSampleStatus] = createSignal("");
export { example, mode, playing, reader, sampleStatus, slow, speaker };

export const stateOf = (source: Source) => {
  const active = playing();
  return active?.source === source ? active.state : undefined;
};

export const availableSpeakers = document.documentElement.hasAttribute("data-owner")
  ? speakers
  : kokoroSpeakers;
const savedSpeaker = stored("lingua-speaker");
if (isSpeaker(savedSpeaker) && Object.hasOwn(availableSpeakers, savedSpeaker)) setSpeaker(savedSpeaker);

let context: AudioContext | undefined;
let current:
  | {
      from: Source;
      controller: AbortController;
      source?: AudioBufferSourceNode;
      seekTarget?: HTMLElement;
      follow: boolean;
      paused: boolean;
      message: string;
      state: "loading" | "playing";
      controls: boolean;
    }
  | undefined;
let engine: Promise<{ speak: Engine; wasm: WebAssembly.Module | ArrayBuffer }> | undefined;
let worker: Worker | undefined;
let loaded: Language | undefined;
let cancel: (() => void) | undefined;
let activeLanguage: Language | undefined;

// Bounded LRU cache of decoded clips so repeated taps, replays, and seeks are instant.
const clipCache = new Map<string, Recording>();
const maxCachedClips = 40;
function getCachedClip(key: string) {
  const hit = clipCache.get(key);
  if (!hit) return;
  clipCache.delete(key);
  clipCache.set(key, hit);
  return hit;
}
function setCachedClip(key: string, value: Recording) {
  if (clipCache.has(key)) clipCache.delete(key);
  clipCache.set(key, value);
  if (clipCache.size > maxCachedClips) {
    const oldest = clipCache.keys().next().value;
    if (oldest !== undefined) clipCache.delete(oldest);
  }
}

// Cache thread/composer vertical bounds so word highlighting doesn't read layout on every word.
let threadTop = 0;
let composerTop = 0;
let boundsReady = false;
function updateBounds() {
  if (!view.thread || !view.composer) return;
  threadTop = view.thread.getBoundingClientRect().top;
  composerTop = view.composer.getBoundingClientRect().top;
}
function ensureBounds() {
  updateBounds();
  if (boundsReady || !view.thread || !view.composer) return;
  boundsReady = true;
  const observer = new ResizeObserver(updateBounds);
  observer.observe(view.thread);
  observer.observe(view.composer);
  window.addEventListener("resize", updateBounds, { passive: true });
}

function unload() {
  worker?.terminate();
  worker = undefined;
  loaded = undefined;
}

export const examplePace = () => (slow() ? "slow" : "normal");

export const engineAvailable = (id: EngineMode, language: Language) =>
  id !== "device" || hasLinguaVoice(language);

export function selectedExample(language: Language) {
  const voice = example();
  return mode() === "cloud" && isExampleVoice(language, voice) ? voice : defaultVoices[language];
}

export function setPlaybackLanguage(language: Language) {
  activeLanguage = language;
  stop();
  unload();
  const voice = stored("lingua-example-" + language);
  setExample(isExampleVoice(language, voice) ? voice : defaultVoices[language]);
  const engine =
    stored("lingua-engine-" + language) ??
    (hasLinguaVoice(language) ? stored("lingua-engine") : null);
  setMode(engine === "basic" || (engine === "device" && hasLinguaVoice(language)) ? engine : "cloud");
}

export function syncPlaybackSettings() {
  const saved = stored("lingua-speaker");
  setSpeaker(isSpeaker(saved) && Object.hasOwn(availableSpeakers, saved) ? saved : defaultSpeaker);
  if (activeLanguage) setPlaybackLanguage(activeLanguage);
}

export function chooseEngine(language: Language, choice: EngineMode) {
  stop();
  unload();
  setMode(choice);
  store("lingua-engine-" + language, choice);
}

export function chooseExample(language: Language, voice: ExampleVoice) {
  setExample(voice);
  store("lingua-example-" + language, voice);
}

export function chooseSpeaker(voice: Speaker) {
  setSpeaker(voice);
  store("lingua-speaker", voice);
}

export function toggleSpeed() {
  stop();
  setSlow((slow) => !slow);
}

type Recording = { clip: AudioBuffer; starts?: number[] };

async function decode(ctx: AudioContext, response: Response): Promise<Recording> {
  const clip = await ctx.decodeAudioData(await response.arrayBuffer());
  const timing = response.headers.get("X-Word-Starts");
  if (timing) {
    try {
      return { clip, starts: JSON.parse(timing) };
    } catch {
      // Older servers can omit the optional timing data.
    }
  }
  return { clip };
}

async function neuralVoice(
  ctx: AudioContext,
  language: Language,
  phrase: string,
  slow: boolean,
  signal: AbortSignal,
) {
  const voice = mode() === "device" ? "lingua" : selectedExample(language);
  const cacheKey = `p|${mode()}|${voice}|${language}|${slow ? 1 : 0}|${phrase}`;
  const cached = getCachedClip(cacheKey);
  if (cached) return cached;
  const greeting = greetingFile(language, voice, slow);
  if (greeting && phrase === languages[language].greeting) {
    const response = await fetch("/speech/" + greeting, { signal });
    if (!response.ok) throw new Error("Missing neural greeting");
    const recording = await decode(ctx, response);
    setCachedClip(cacheKey, recording);
    return recording;
  }
  if (mode() === "cloud") {
    if (!current?.controls && !current?.source) setStatus("Preparing cloud voice… Tap again to cancel.");
    const response = await fetch("/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language, phrase, slow, voice }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(55000)]),
    });
    if (!response.ok) throw new Error("Cloud voice unavailable");
    const recording = await decode(ctx, response);
    setCachedClip(cacheKey, recording);
    return recording;
  }
  if (!hasLinguaVoice(language)) throw new Error("Device voice unavailable");
  if (loaded !== language) {
    unload();
    if (!current?.controls && !current?.source)
      setStatus("Loading voice (up to 75 MiB)… Tap again to cancel.");
    worker = new Worker("/speech/voice-worker.js", { type: "module" });
    loaded = language;
  }
  const instance = worker!;
  const { pcm, starts } = await new Promise<{ pcm: Float32Array<ArrayBuffer>; starts?: number[] }>(
    (resolve, reject) => {
      const timer = window.setTimeout(fail, 60000);
      function fail() {
        clearTimeout(timer);
        cancel = undefined;
        unload();
        reject(new Error("Voice unavailable"));
      }
      cancel = fail;
      instance.onerror = fail;
      instance.onmessage = ({ data }) => {
        if (!data) return fail();
        clearTimeout(timer);
        cancel = undefined;
        resolve(data instanceof Float32Array ? { pcm: data } : data);
      };
      instance.postMessage({ language, phrase, slow });
    },
  );
  // The Latin author's demo uses 22.05 kHz, the same rate as both Piper voices.
  const clip = ctx.createBuffer(1, pcm.length, 22050);
  clip.copyToChannel(pcm, 0);
  const recording = { clip, starts };
  setCachedClip(cacheKey, recording);
  return recording;
}

async function loadEngine() {
  const url = "/speech/espeak-ng.js";
  const [module, response] = await Promise.all([import(/* @vite-ignore */ url), fetch("/speech/espeak-ng.wasm")]);
  if (!response.ok) throw new Error("Speech engine unavailable");
  const bytes = await response.arrayBuffer();
  const wasm = await WebAssembly.compile(bytes).catch(() => bytes);
  return { speak: module.default as Engine, wasm };
}

async function audio(language: Language, phrase: string, slow: boolean) {
  if (phrase === languages[language].greeting) {
    const response = await fetch(`/speech/${language}${slow ? "-slow" : ""}.wav`);
    if (!response.ok) throw new Error("Greeting unavailable");
    return response.arrayBuffer();
  }
  engine ??= loadEngine().catch((error) => {
    engine = undefined;
    throw error;
  });
  const { speak, wasm } = await engine;
  const bytes = await synthesize(speak, language, phrase, slow, wasm);
  return bytes.slice().buffer;
}

// Reflect the active clip in the interface. Everything else in this module is plain audio code.
function publish() {
  setPlaying(current && { source: current.from, state: current.state });
  setReader(
    current?.controls
      ? current.paused
        ? { state: "paused", message: "Paused" }
        : { state: current.state, message: current.message }
      : undefined,
  );
}

// Suspending the audio clock preserves both the exact playback position and
// word timing. A clip that finishes loading while paused waits for resume.
export async function togglePause() {
  if (!current || !context) return;
  const active = current;
  active.paused = !active.paused;
  publish();
  try {
    if (active.paused) await context.suspend();
    else await context.resume();
  } catch {
    if (current !== active) return;
    stop();
    setStatus("Playback interrupted. Tap Read aloud to restart.");
  }
}

export function stop() {
  stopRecordingPlayback();
  if (!current) return;
  const { from, source, controller, seekTarget } = current;
  current = undefined;
  seekTarget?.classList.remove("seeking");
  controller.abort();
  cancel?.();
  source?.stop();
  if (from.kind === "sample") setSampleStatus("");
  else setStatus("");
  publish();
}

export function stopSample() {
  if (current?.from.kind === "sample") stop();
}

async function narration(
  ctx: AudioContext,
  text: string,
  speaker: Speaker,
  signal: AbortSignal,
  timing: boolean,
) {
  const cacheKey = `n|${speaker}|${timing ? 1 : 0}|${text}`;
  const cached = getCachedClip(cacheKey);
  if (cached) return cached;
  const response = await fetch("/narrate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, speaker, timing }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  if (response.status === 429) throw new Error("limit");
  if (!response.ok) throw new Error("Narration unavailable");
  const recording = await decode(ctx, response);
  setCachedClip(cacheKey, recording);
  return recording;
}

async function pronunciation(
  ctx: AudioContext,
  language: Language,
  phrase: string,
  signal: AbortSignal,
) {
  const neural = mode() !== "basic";
  if (neural) {
    try {
      return { ...(await neuralVoice(ctx, language, phrase, slow(), signal)), fallback: false };
    } catch {
      signal.throwIfAborted();
      if (!current?.controls) setStatus("Neural voice unavailable. Loading basic voice…");
    }
  }
  const basicKey = `b|${language}|${slow() ? 1 : 0}|${phrase}`;
  const cached = getCachedClip(basicKey);
  if (cached) return { ...cached, fallback: neural };
  const recording = {
    clip: await ctx.decodeAudioData(await audio(language, phrase, slow())),
    starts: undefined,
  };
  setCachedClip(basicKey, recording);
  return { ...recording, fallback: neural };
}

// Replays use the exact same recording. Previewing never changes the lesson voice.
const samples = new Map<string, Recording>();
async function preview(
  ctx: AudioContext,
  id: string,
  language: Language | undefined,
  text: string,
  signal: AbortSignal,
) {
  const key = (language ?? "english") + "-" + id;
  const saved = samples.get(key);
  if (saved) return saved;
  let recording: Recording;
  const file = language && isExampleVoice(language, id)
    ? sampleFile(language, id)
    : isKokoroSpeaker(id) ? englishSampleFile(id) : undefined;
  if (file) {
    const response = await fetch("/speech/" + file, { signal });
    if (!response.ok) throw new Error("Preview unavailable");
    recording = await decode(ctx, response);
  } else if (isSpeaker(id)) {
    recording = await narration(ctx, text, id, signal, false);
  } else {
    throw new Error("Unknown voice");
  }
  samples.set(key, recording);
  return recording;
}

export type Part = { phrase: string; example: boolean; words?: HTMLElement[] };

function followWords(
  source: AudioBufferSourceNode,
  words: HTMLElement[],
  signal: AbortSignal,
  timing?: number[],
) {
  ensureBounds();
  const began = source.context.currentTime;
  const clip = source.buffer!;
  const starts =
    Array.isArray(timing) &&
    timing.length === words.length &&
    timing.every(
      (t, i) => Number.isFinite(t) && t >= 0 && t < clip.duration && (!i || t > timing[i - 1]!),
    )
      ? timing
      : wordStarts(
          clip.getChannelData(0),
          clip.sampleRate,
          words.map((word) => word.textContent!),
        );
  let index = -1;
  let frame: number;
  function update() {
    if (source.context.state !== "running") return;
    const elapsed = source.context.currentTime - began;
    let next = index;
    while (next + 1 < starts.length && starts[next + 1]! <= elapsed) next++;
    if (next !== index) {
      words[index]?.classList.remove("speaking");
      index = next;
      const word = words[index]!;
      word.classList.add("speaking");
      if (current?.follow) {
        const bounds = word.getBoundingClientRect();
        if (bounds.top < threadTop || bounds.bottom > composerTop - 12)
          word.scrollIntoView({ block: "center", behavior: "instant" });
      }
    }
    if (index + 1 < starts.length) frame = requestAnimationFrame(update);
  }
  function stateChanged() {
    cancelAnimationFrame(frame);
    update();
  }
  function clear() {
    source.context.removeEventListener("statechange", stateChanged);
    cancelAnimationFrame(frame);
    words[index]?.classList.remove("speaking");
    signal.removeEventListener("abort", clear);
  }
  source.context.addEventListener("statechange", stateChanged);
  signal.addEventListener("abort", clear, { once: true });
  source.addEventListener("ended", clear, { once: true, signal });
  update();
}

export async function playClips(
  from: Source,
  parts: Part[],
  voice: Speaker,
  language?: Language,
  seekTarget?: HTMLElement,
) {
  const toggle = !seekTarget && current?.from === from;
  stop();
  if (toggle || !parts.length) return;
  const active: NonNullable<typeof current> = {
    from,
    seekTarget,
    controller: new AbortController(),
    follow: true,
    paused: false,
    message: "",
    state: "loading",
    controls: from.kind === "reading" || from.kind === "example",
  };
  current = active;
  seekTarget?.classList.add("seeking");
  const { signal } = active.controller;
  const notify = from.kind === "sample" ? setSampleStatus : setStatus;
  const reading = from.kind === "reading";
  const showControls = active.controls;
  publish();
  function voiceLanguage(example: boolean) {
    return example && language ? languages[language].name : "English";
  }
  function waiting(example: boolean) {
    active.state = "loading";
    active.message = "Preparing " + voiceLanguage(example) + "…";
    publish();
  }
  // Let the learner scroll ahead or back without pulling the thread away.
  for (const event of ["wheel", "touchmove", "pointerdown"]) {
    view.thread.addEventListener(
      event,
      () => {
        active.follow = false;
      },
      {
        passive: true,
        once: true,
        signal,
      },
    );
  }
  if (showControls) waiting(parts[0]!.example);
  else notify("Preparing audio…");
  try {
    // Unlock playback on the original tap, before downloading speech data on mobile.
    const ctx = (context ??= new AudioContext());
    await ctx.resume();
    // Pipeline up to 2 clips ahead in Cloud mode; Device mode synthesizes 1 at a time.
    const prefetchAhead = mode() === "cloud" && !from.id ? 2 : 1;
    const loadPart = ({ phrase, example, words }: Part) =>
      from.id
        ? preview(ctx, from.id, language, phrase, signal).then((r) => ({ ...r, fallback: false }))
        : example && language
          ? pronunciation(ctx, language, phrase, signal)
          : narration(ctx, phrase, voice, signal, (words?.length ?? 0) > 1).then((r) => ({
              ...r,
              fallback: false,
            }));
    type Prepared = Promise<{ clip: AudioBuffer; starts?: number[]; fallback: boolean }>;
    const prepared: Prepared[] = [];
    const schedule = (index: number) => {
      if (index < parts.length && !prepared[index] && !signal.aborted) {
        const task = loadPart(parts[index]!);
        task.catch(() => {});
        prepared[index] = task;
      }
    };
    schedule(0);
    let ended = Promise.resolve();
    for (let i = 0; i < parts.length; i++) {
      const { example, words } = parts[i]!;
      if (signal.aborted) return;
      // Preloading is silent. Show a wait only if the last clip finishes
      // before the next one is ready, including when switching back to English.
      let pending = true;
      if (showControls && active.source) {
        void ended.then(() => {
          if (pending && !signal.aborted) waiting(example);
        });
      }
      schedule(i);
      for (let ahead = 1; ahead <= prefetchAhead; ahead++) schedule(i + ahead);
      const { clip, fallback, starts } = await prepared[i]!;
      pending = false;
      await ended;
      if (signal.aborted) return;
      const source = ctx.createBufferSource();
      active.source = source;
      source.buffer = clip;
      source.connect(ctx.destination);
      ended = new Promise<void>((resolve) => {
        source.onended = () => resolve();
      });
      source.start();
      active.seekTarget?.classList.remove("seeking");
      active.seekTarget = undefined;
      if (words?.length) followWords(source, words, signal, starts);
      active.state = "playing";
      if (showControls) {
        active.message = fallback
          ? "Playing basic voice"
          : reading
            ? "Tap a word to jump"
            : "Playing " + voiceLanguage(example);
      } else {
        notify(
          fallback ? "Playing basic voice · Tap again to stop" : "Playing · Tap again to stop",
        );
      }
      publish();
    }
    await ended;
    if (current === active) stop();
  } catch (error) {
    if (current !== active) return;
    stop();
    notify(
      error instanceof Error && error.message === "limit"
        ? "Voice limit reached. Try again in a minute."
        : "Audio unavailable. Please try again.",
    );
  }
}

export function play(from: Source, language: Language, phrase: string) {
  if (!/\p{L}/u.test(phrase) || phrase.length > 300) {
    stop();
    setStatus("Type or select a phrase of up to 300 characters to hear it.");
    return;
  }
  return playClips(from, [{ phrase, example: true }], speaker(), language);
}

export function playSample(from: Source, language: Language | undefined) {
  if (!language) return playClips(from, [{ phrase: englishSample, example: false }], speaker());
  const phrase = languages[language].passage.split(" — ")[1]!;
  return playClips(from, [{ phrase, example: true }], speaker(), language);
}
