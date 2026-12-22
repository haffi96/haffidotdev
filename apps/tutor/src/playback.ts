import { stopRecordingPlayback } from "./voice-player";
import {
  defaultSpeaker, englishSample, englishSampleFile, isKokoroSpeaker, isSpeaker, replyParts,
  kokoroSpeakers, speakers, speechRanges, type Speaker,
} from "./voices";
import { wordStarts } from "./word-timing";
import { defaultVoices, exampleVoices, greetingFile, isExampleVoice, sampleFile } from "./example-voices";
import { hasLinguaVoice, type Language, languages } from "./languages";
import { type Engine, synthesize } from "./synthesis";

const status = document.getElementById("status")!;
const speed = document.getElementById("speed")!;
const reader = document.getElementById("reader")!;
const readerStatus = document.getElementById("reader-status")!;
const pause = document.querySelector<HTMLButtonElement>("#pause")!;
let slow = false;
export const examplePace = () => (slow ? "slow" : "normal");
let context: AudioContext | undefined;
let current:
  | {
      button: HTMLButtonElement;
      controller: AbortController;
      source?: AudioBufferSourceNode;
      seekTarget?: HTMLElement;
      follow: boolean;
      paused: boolean;
      message: string;
    }
  | undefined;
let engine: Promise<{ speak: Engine; wasm: ArrayBuffer }> | undefined;

const mode = document.querySelector<HTMLButtonElement>("#mode")!;
const menu = document.getElementById("engines")!;
const options = menu.querySelectorAll<HTMLButtonElement>("button");
let worker: Worker | undefined;
let loaded: Language | undefined;
let cancel: (() => void) | undefined;

function unload() {
  worker?.terminate();
  worker = undefined;
  loaded = undefined;
}

export function closePicker() {
  menu.hidden = true;
  mode.setAttribute("aria-expanded", "false");
}

function choose(option: HTMLButtonElement) {
  stop();
  unload();
  mode.value = option.dataset.engine!;
  document.getElementById("example-picker")!.hidden = mode.value !== "cloud";
  const label = option.querySelector("span")!.firstChild!.textContent!;
  mode.title = "Playback mode · " + option.querySelector("small")!.textContent;
  mode.setAttribute("aria-label", "Playback mode, " + label);
  mode.querySelector("span")!.replaceChildren(option.querySelector("svg")!.cloneNode(true), label);
  options.forEach((row) => row.setAttribute("aria-pressed", String(row === option)));
  closePicker();
}

const examples = document.querySelector<HTMLButtonElement>("#example-voice")!;
let activeLanguage: Language;

export function selectedExample(language: Language) {
  if (mode.value === "cloud" && isExampleVoice(language, examples.value)) return examples.value;
  return defaultVoices[language];
}

export function setPlaybackLanguage(language: Language) {
  activeLanguage = language;
  const label = languages[language].name;
  document.getElementById("voice-label")!.textContent = label + " voice";
  document.getElementById("speed-label")!.textContent = label + " speed";
  speed.setAttribute("aria-label", "Slow " + label + " playback");
  examples.value = defaultVoices[language];
  let engine = "cloud";
  try {
    const stored = localStorage.getItem("lingua-example-" + language);
    if (isExampleVoice(language, stored)) examples.value = stored;
    engine =
      localStorage.getItem("lingua-engine-" + language) ??
      (hasLinguaVoice(language) ? localStorage.getItem("lingua-engine") : null) ??
      engine;
  } catch {}
  displayExample();
  options.forEach((option) => {
    option.hidden = option.dataset.engine === "device" && !hasLinguaVoice(language);
  });
  choose(
    Array.from(options).find((option) => !option.hidden && option.dataset.engine === engine) ??
      options[0]!,
  );
}

mode.onclick = () => {
  if (!menu.hidden) return closePicker();
  menu.hidden = false;
  mode.setAttribute("aria-expanded", "true");
  menu.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!.focus();
};
options.forEach((option) => {
  option.onclick = () => {
    choose(option);
    try {
      localStorage.setItem("lingua-engine-" + activeLanguage, mode.value);
    } catch {}
    mode.focus();
  };
  option.onkeydown = (event) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const visible = Array.from(options).filter((row) => !row.hidden);
      const i = visible.indexOf(option);
      visible[(i + (event.key === "ArrowUp" ? -1 : 1) + visible.length) % visible.length]!.focus();
    }
  };
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !menu.hidden) {
    event.preventDefault();
    closePicker();
    mode.focus();
  }
});
function outside(event: Event) {
  if (!menu.hidden && !mode.parentElement!.contains(event.target as Node)) closePicker();
}
document.addEventListener("pointerdown", outside);
document.addEventListener("focusin", outside);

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

async function neuralVoice(ctx: AudioContext, language: Language, phrase: string, slow: boolean) {
  const voice = mode.value === "device" ? "lingua" : selectedExample(language);
  const greeting = greetingFile(language, voice, slow);
  if (greeting && phrase === languages[language].greeting) {
    const response = await fetch("/speech/" + greeting);
    if (!response.ok) throw new Error("Missing neural greeting");
    return decode(ctx, response);
  }
  if (mode.value === "cloud") {
    const controller = new AbortController();
    const abort = () => controller.abort();
    cancel = abort;
    const timer = window.setTimeout(abort, 55000);
    if (reader.hidden && !current?.source)
      status.textContent = "Preparing cloud voice… Tap again to cancel.";
    try {
      const response = await fetch("/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language, phrase, slow, voice }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Cloud voice unavailable");
      return await decode(ctx, response);
    } finally {
      clearTimeout(timer);
      if (cancel === abort) cancel = undefined;
    }
  }
  if (!hasLinguaVoice(language)) throw new Error("Device voice unavailable");
  if (loaded !== language) {
    unload();
    if (reader.hidden && !current?.source)
      status.textContent = "Loading voice (up to 75 MiB)… Tap again to cancel.";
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
  return { clip, starts };
}

async function loadEngine() {
  const url = "/speech/espeak-ng.js";
  const [module, response] = await Promise.all([import(url), fetch("/speech/espeak-ng.wasm")]);
  if (!response.ok) throw new Error("Speech engine unavailable");
  return { speak: module.default as Engine, wasm: await response.arrayBuffer() };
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

const speakerPicker = document.querySelector<HTMLDialogElement>("#speaker-picker")!;
const speakerButton = document.querySelector<HTMLButtonElement>("#speaker")!;
const sampleStatus = document.getElementById("sample-status")!;
const sampleHint = sampleStatus.textContent;
const availableSpeakers = document.documentElement.hasAttribute("data-owner") ? speakers : kokoroSpeakers;
let speaker: Speaker = defaultSpeaker;
try {
  const saved = localStorage.getItem("lingua-speaker");
  if (isSpeaker(saved) && Object.hasOwn(availableSpeakers, saved)) speaker = saved;
} catch {}

export function selectedSpeaker() {
  return speaker;
}

function displayChoice(button: HTMLButtonElement, label: string, name: string) {
  button.querySelector("span")!.textContent = name;
  button.title = label + " · " + name;
  button.setAttribute("aria-label", label + ", " + name);
}

function displayExample() {
  const choice = exampleVoices(activeLanguage).find(([id]) => id === examples.value)!;
  displayChoice(examples, languages[activeLanguage].name + " voice", choice[1].name);
}

displayChoice(speakerButton, "English voice", speakers[speaker].name);

function openVoices(english: boolean) {
  stop();
  closePicker();
  const language = english ? "English" : languages[activeLanguage].name;
  document.getElementById("speaker-title")!.textContent = language + " voice";
  document.getElementById("speaker-hint")!.textContent = english
    ? "For English explanations and calls. Kokoro can take a few seconds to start."
    : "This voice reads " + language + " words and phrases in lessons and calls.";
  const selected = english ? speaker : examples.value;
  const voices = english ? Object.entries(availableSpeakers) : exampleVoices(activeLanguage);
  const template = document.querySelector<HTMLTemplateElement>("#speaker-row")!;
  const list = speakerPicker.querySelector(".speakers")!;
  list.replaceChildren();
  let group = "";
  for (const [id, { name, hint }] of voices) {
    if (english) {
      const model = isKokoroSpeaker(id) ? "Kokoro 82M" : "Deepgram Aura-2";
      if (model !== group) {
        const heading = document.createElement("h3");
        group = model;
        heading.textContent = model;
        list.append(heading);
      }
    }
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const sample = row.querySelector<HTMLButtonElement>(".sample")!;
    sample.dataset.sample = id;
    sample.title = "Preview " + name;
    sample.setAttribute("aria-label", sample.title);
    const option = row.querySelector<HTMLButtonElement>(".option")!;
    option.dataset.speaker = id;
    option.setAttribute("aria-pressed", String(id === selected));
    option.querySelector("b")!.textContent = english && id === defaultSpeaker ? name + " · Default" : name;
    option.querySelector("small")!.textContent = hint;
    list.append(row);
  }
  list.scrollTop = 0;
  sampleStatus.textContent = sampleHint;
  speakerPicker.showModal();
}

speakerButton.onclick = () => openVoices(true);
examples.onclick = () => openVoices(false);
speakerPicker.onclose = () => {
  if (current?.button.dataset.sample) stop();
};
speakerPicker.onclick = (event) => {
  const button = (event.target as Element).closest("button");
  if (!button) {
    if (event.target === speakerPicker) {
      const box = speakerPicker.getBoundingClientRect();
      if (
        event.clientX < box.left ||
        event.clientX > box.right ||
        event.clientY < box.top ||
        event.clientY > box.bottom
      )
        speakerPicker.close();
    }
    return;
  }
  const { sample, speaker: choice } = button.dataset;
  if (isSpeaker(sample)) {
    void playClips(button, [{ phrase: englishSample, example: false }], sample);
    return;
  }
  if (isExampleVoice(activeLanguage, sample)) {
    const phrase = languages[activeLanguage].passage.split(" — ")[1]!;
    void playClips(button, [{ phrase, example: true }], speaker, activeLanguage);
    return;
  }
  if (isExampleVoice(activeLanguage, choice)) {
    examples.value = choice;
    try {
      localStorage.setItem("lingua-example-" + activeLanguage, choice);
    } catch {}
    displayExample();
  } else if (isSpeaker(choice)) {
    speaker = choice;
    try {
      localStorage.setItem("lingua-speaker", speaker);
    } catch {}
    displayChoice(speakerButton, "English voice", speakers[speaker].name);
  }
  speakerPicker.close();
};

function updateReader() {
  if (!current || reader.hidden) return;
  const { paused, button, message } = current;
  reader.dataset.state = paused ? "paused" : button.dataset.playing;
  readerStatus.textContent = paused ? "Paused" : message;
  pause.title = paused ? "Resume" : "Pause";
  pause.setAttribute("aria-label", pause.title);
}

// Suspending the audio clock preserves both the exact playback position and
// word timing. A clip that finishes loading while paused waits for resume.
pause.onclick = async () => {
  if (!current || !context) return;
  const active = current;
  active.paused = !active.paused;
  updateReader();
  try {
    if (active.paused) await context.suspend();
    else await context.resume();
  } catch {
    if (current !== active) return;
    stop();
    status.textContent = "Playback interrupted. Tap Read aloud to restart.";
  }
};
document.getElementById("stop")!.onclick = stop;

export function stop() {
  stopRecordingPlayback();
  if (!current) return;
  const { button, source, controller, seekTarget } = current;
  current = undefined;
  seekTarget?.classList.remove("seeking");
  reader.hidden = true;
  readerStatus.textContent = "";
  controller.abort();
  cancel?.();
  source?.stop();
  button.removeAttribute("data-playing");
  button.removeAttribute("aria-pressed");
  if (button.classList.contains("read-aloud")) button.textContent = "Read aloud";
  if (button.dataset.sample) {
    sampleStatus.textContent = sampleHint;
    button.setAttribute("aria-label", button.title);
  } else status.textContent = "";
}

speed.onclick = () => {
  stop();
  slow = !slow;
  speed.setAttribute("aria-pressed", String(slow));
  speed.textContent = slow ? "Slow" : "Normal";
};

async function narration(
  ctx: AudioContext,
  text: string,
  speaker: Speaker,
  signal: AbortSignal,
  timing: boolean,
) {
  const response = await fetch("/narrate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, speaker, timing }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  if (response.status === 429) throw new Error("limit");
  if (!response.ok) throw new Error("Narration unavailable");
  return decode(ctx, response);
}

async function pronunciation(
  ctx: AudioContext,
  language: Language,
  phrase: string,
  signal: AbortSignal,
) {
  const neural = mode.value !== "basic";
  if (neural) {
    try {
      return { ...(await neuralVoice(ctx, language, phrase, slow)), fallback: false };
    } catch {
      signal.throwIfAborted();
      if (reader.hidden) status.textContent = "Neural voice unavailable. Loading basic voice…";
    }
  }
  return {
    clip: await ctx.decodeAudioData(await audio(language, phrase, slow)),
    starts: undefined,
    fallback: neural,
  };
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

type Part = { phrase: string; example: boolean; words?: HTMLElement[] };

function followWords(
  source: AudioBufferSourceNode,
  words: HTMLElement[],
  signal: AbortSignal,
  timing?: number[],
) {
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
        const top = document.getElementById("thread")!.getBoundingClientRect().top;
        const bottom = document.getElementById("composer")!.getBoundingClientRect().top;
        if (bounds.top < top || bounds.bottom > bottom - 12)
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

async function playClips(
  button: HTMLButtonElement,
  parts: Part[],
  voice: Speaker,
  language?: Language,
  seekTarget?: HTMLElement,
) {
  const toggle = !seekTarget && current?.button === button;
  stop();
  if (toggle || !parts.length) return;
  const active: NonNullable<typeof current> = {
    button,
    seekTarget,
    controller: new AbortController(),
    follow: true,
    paused: false,
    message: "",
  };
  current = active;
  seekTarget?.classList.add("seeking");
  const { signal } = active.controller;
  const notice = button.dataset.sample ? sampleStatus : status;
  if (button.dataset.sample) button.setAttribute("aria-label", "Stop preview");
  button.dataset.playing = "loading";
  button.setAttribute("aria-pressed", "true");
  const reading = button.classList.contains("read-aloud");
  if (reading) button.textContent = "Stop reading";
  const showControls = reading || button.classList.contains("example");
  if (showControls) {
    status.textContent = "";
    reader.hidden = false;
  }
  function voiceLanguage(example: boolean) {
    return example && language ? languages[language].name : "English";
  }
  function waiting(example: boolean) {
    button.dataset.playing = "loading";
    active.message = "Preparing " + voiceLanguage(example) + "…";
    updateReader();
  }
  // Let the learner scroll ahead or back without pulling the thread away.
  for (const event of ["wheel", "touchmove", "pointerdown"]) {
    document.getElementById("thread")!.addEventListener(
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
  else notice.textContent = "Preparing audio…";
  try {
    // Unlock playback on the original tap, before downloading speech data on mobile.
    const ctx = (context ??= new AudioContext());
    await ctx.resume();
    // Prepare one clip ahead. Only one device synthesis runs at a time.
    let ended = Promise.resolve();
    for (const { phrase, example, words } of parts) {
      if (signal.aborted) return;
      // Preloading is silent. Show a wait only if the last clip finishes
      // before the next one is ready, including when switching back to English.
      let pending = true;
      if (showControls && active.source) {
        void ended.then(() => {
          if (pending && !signal.aborted) waiting(example);
        });
      }
      const { clip, fallback, starts } = button.dataset.sample
        ? { ...(await preview(ctx, button.dataset.sample, language, phrase, signal)), fallback: false }
        : example && language
          ? await pronunciation(ctx, language, phrase, signal)
          : {
              ...(await narration(ctx, phrase, voice, signal, (words?.length ?? 0) > 1)),
              fallback: false,
            };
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
      button.dataset.playing = "playing";
      if (showControls) {
        active.message = fallback
          ? "Playing basic voice"
          : reading
            ? "Tap a word to jump"
            : "Playing " + voiceLanguage(example);
        updateReader();
      } else {
        notice.textContent = fallback
          ? "Playing basic voice · Tap again to stop"
          : "Playing · Tap again to stop";
      }
    }
    await ended;
    if (current === active) stop();
  } catch (error) {
    if (current !== active) return;
    stop();
    notice.textContent =
      error instanceof Error && error.message === "limit"
        ? "Voice limit reached. Try again in a minute."
        : "Audio unavailable. Please try again.";
  }
}

export function play(button: HTMLButtonElement, language: Language, phrase: string) {
  if (!/\p{L}/u.test(phrase) || phrase.length > 300) {
    stop();
    status.textContent = "Type or select a phrase of up to 300 characters to hear it.";
    return;
  }
  return playClips(button, [{ phrase, example: true }], speaker, language);
}

const words = new Intl.Segmenter(undefined, { granularity: "word" });

export function renderReply(body: HTMLElement, language: Language, message: string) {
  const parts = replyParts(message, language);
  const spans = parts.map((): HTMLElement[] => []);
  function clips(index = 0, offset = 0, single = false) {
    return speechRanges(single ? parts.slice(0, index + 1) : parts, index, offset, speaker).map(
      ({ phrase, example, part, start }) => ({
        phrase,
        example,
        words: spans[part]!.filter((word) => {
          const position = Number(word.dataset.offset);
          return position >= start && position < start + phrase.length;
        }),
      }),
    );
  }
  const read = document.createElement("button");
  read.type = "button";
  read.className = "listen read-aloud";
  read.textContent = "Read aloud";
  read.title = "Read the reply with Lingua’s cloud voice";
  read.onclick = () => void playClips(read, clips(), speaker, language);

  function guide(text: string) {
    const span = document.createElement("span");
    span.className = text.includes("\n") ? "reading-guide verse" : "reading-guide";
    span.dir = "ltr";
    span.title = "Pronunciation guide";
    span.textContent = text;
    return span;
  }
  for (const [index, part] of parts.entries()) {
    if (part.silent) {
      body.append(guide(part.phrase));
      continue;
    }
    let parent = body;
    if (part.example) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "example listen";
      button.lang = languages[language].tag;
      button.dir = "auto";
      button.setAttribute("aria-label", "Hear " + part.phrase);
      if (part.phrase.includes("\n")) button.classList.add("passage");
      button.onclick = () => void playClips(button, clips(index, 0, true), speaker, language);
      body.append(button);
      parent = button;
    }
    for (const { segment, index: offset, isWordLike } of words.segment(part.phrase)) {
      if (!isWordLike) {
        parent.append(segment);
        continue;
      }
      const word = document.createElement("span");
      word.textContent = segment;
      word.dataset.part = String(index);
      word.dataset.offset = String(offset);
      spans[index]!.push(word);
      parent.append(word);
    }
    if (part.reading) body.append(" ", guide(part.reading));
  }
  read.hidden = !spans.some((group) => group.length);

  // Capture word taps before the example button can start a standalone clip.
  body.addEventListener(
    "click",
    (event) => {
      if (current?.button !== read || !window.getSelection()?.isCollapsed) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.dataset.part) return;
      event.stopPropagation();
      const rest = clips(Number(target.dataset.part), Number(target.dataset.offset));
      void playClips(read, rest, speaker, language, target);
    },
    true,
  );
  return read;
}
