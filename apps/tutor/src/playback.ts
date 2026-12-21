import { portions, speakers, isSpeaker, defaultSpeaker, narrationChunks, type Speaker } from "./voices";
import { type Language, languages } from "./languages";
import { type Engine, synthesize } from "./synthesis";

const status = document.getElementById("status")!;
const speed = document.getElementById("speed")!;
let slow = false;
let context: AudioContext | undefined;
let current:
  { button: HTMLButtonElement; controller: AbortController; source?: AudioBufferSourceNode } | undefined;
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
  const label = option.querySelector("span")!.firstChild!.textContent!;
  mode.title = "Pronunciation accuracy · " + option.querySelector("small")!.textContent;
  mode.setAttribute("aria-label", "Pronunciation accuracy, " + label);
  mode.querySelector("span")!.replaceChildren(option.querySelector("svg")!.cloneNode(true), label);
  options.forEach((row) => row.setAttribute("aria-pressed", String(row === option)));
  closePicker();
}

let preference = "cloud";
try {
  preference = localStorage.getItem("scribe-engine") ?? preference;
} catch {}
choose(Array.from(options).find((option) => option.dataset.engine === preference) ?? options[0]!);

mode.onclick = () => {
  if (!menu.hidden) return closePicker();
  menu.hidden = false;
  mode.setAttribute("aria-expanded", "true");
  menu.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!.focus();
};
options.forEach((option, i) => {
  option.onclick = () => {
    choose(option);
    try {
      localStorage.setItem("scribe-engine", mode.value);
    } catch {}
    mode.focus();
  };
  option.onkeydown = (event) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      options[(i + (event.key === "ArrowUp" ? -1 : 1) + options.length) % options.length]!.focus();
    }
  };
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !menu.hidden) {
    closePicker();
    mode.focus();
  }
});
function outside(event: Event) {
  if (!menu.hidden && !mode.parentElement!.contains(event.target as Node)) closePicker();
}
document.addEventListener("pointerdown", outside);
document.addEventListener("focusin", outside);

async function naturalVoice(ctx: AudioContext, language: Language, phrase: string, slow: boolean) {
  if (phrase === languages[language].greeting) {
    const response = await fetch(`/speech/${language}-neural${slow ? "-slow" : ""}.wav`);
    if (!response.ok) throw new Error("Missing neural greeting");
    return ctx.decodeAudioData(await response.arrayBuffer());
  }
  if (mode.value === "cloud") {
    const controller = new AbortController();
    const abort = () => controller.abort();
    cancel = abort;
    const timer = window.setTimeout(abort, 55000);
    status.textContent = "Preparing cloud voice… Tap again to cancel.";
    try {
      const response = await fetch("/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language, phrase, slow }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Cloud voice unavailable");
      return await ctx.decodeAudioData(await response.arrayBuffer());
    } finally {
      clearTimeout(timer);
      if (cancel === abort) cancel = undefined;
    }
  }
  if (loaded !== language) {
    unload();
    status.textContent = "Loading voice (up to 75 MiB)… Tap again to cancel.";
    worker = new Worker("/speech/voice-worker.js", { type: "module" });
    loaded = language;
  }
  const instance = worker!;
  const samples = await new Promise<Float32Array<ArrayBuffer>>((resolve, reject) => {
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
      resolve(data);
    };
    instance.postMessage({ language, phrase, slow });
  });
  // The Latin author's demo uses 22.05 kHz, the same rate as both Piper voices.
  const clip = ctx.createBuffer(1, samples.length, 22050);
  clip.copyToChannel(samples, 0);
  return clip;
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
let speaker: Speaker = defaultSpeaker;
try {
  const saved = localStorage.getItem("scribe-speaker");
  if (isSpeaker(saved)) speaker = saved;
} catch {}

export function selectedSpeaker() {
  return speaker;
}

function displaySpeaker() {
  const name = speakers[speaker].name;
  speakerButton.querySelector("span")!.textContent = name;
  speakerButton.title = "Scribe voice · " + name;
  speakerButton.setAttribute("aria-label", "Scribe voice, " + name);
  speakerPicker.querySelectorAll<HTMLButtonElement>("[data-speaker]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.speaker === speaker));
  });
}
displaySpeaker();
speakerButton.onclick = () => {
  stop();
  closePicker();
  sampleStatus.textContent = sampleHint;
  speakerPicker.showModal();
};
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
    void playClips(
      button,
      [{ phrase: "Hello, I'm Scribe. Let's learn a few words together.", example: false }],
      sample,
    );
    return;
  }
  if (isSpeaker(choice)) {
    speaker = choice;
    try {
      localStorage.setItem("scribe-speaker", speaker);
    } catch {}
    displaySpeaker();
  }
  speakerPicker.close();
};

export function stop() {
  if (!current) return;
  const { button, source, controller } = current;
  current = undefined;
  controller.abort();
  cancel?.();
  source?.stop();
  button.removeAttribute("data-playing");
  button.removeAttribute("aria-pressed");
  if (button.classList.contains("read-aloud")) button.textContent = "Read aloud";
  if (button.dataset.sample) sampleStatus.textContent = sampleHint;
  else status.textContent = "";
}

speed.onclick = () => {
  stop();
  slow = !slow;
  speed.setAttribute("aria-pressed", String(slow));
  speed.textContent = slow ? "Slow" : "Normal";
};

async function narration(ctx: AudioContext, text: string, speaker: Speaker, signal: AbortSignal) {
  const response = await fetch("/narrate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, speaker }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  if (response.status === 429) throw new Error("limit");
  if (!response.ok) throw new Error("Narration unavailable");
  return ctx.decodeAudioData(await response.arrayBuffer());
}

async function pronunciation(
  ctx: AudioContext,
  language: Language,
  phrase: string,
  signal: AbortSignal,
) {
  if (mode.value !== "basic") {
    try {
      return { clip: await naturalVoice(ctx, language, phrase, slow), fallback: false };
    } catch {
      signal.throwIfAborted();
      status.textContent = "Neural voice unavailable. Loading basic voice…";
    }
  }
  return {
    clip: await ctx.decodeAudioData(await audio(language, phrase, slow)),
    fallback: mode.value !== "basic",
  };
}

type Part = { phrase: string; example: boolean };

async function playClips(button: HTMLButtonElement, parts: Part[], voice: Speaker, language?: Language) {
  const toggle = current?.button === button;
  stop();
  if (toggle || !parts.length) return;
  const active: NonNullable<typeof current> = { button, controller: new AbortController() };
  current = active;
  const { signal } = active.controller;
  const notice = button.dataset.sample ? sampleStatus : status;
  button.dataset.playing = "loading";
  button.setAttribute("aria-pressed", "true");
  if (button.classList.contains("read-aloud")) button.textContent = "Stop reading";
  notice.textContent = "Preparing audio…";
  try {
    // Unlock playback on the original tap, before downloading speech data on mobile.
    const ctx = (context ??= new AudioContext());
    await ctx.resume();
    // Prepare one clip ahead. Only one device synthesis runs at a time.
    let ended = Promise.resolve();
    for (const { phrase, example } of parts) {
      if (signal.aborted) return;
      const { clip, fallback } =
        example && language
          ? await pronunciation(ctx, language, phrase, signal)
          : { clip: await narration(ctx, phrase, voice, signal), fallback: false };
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
      button.dataset.playing = "playing";
      notice.textContent = fallback
        ? "Playing basic voice · Tap again to stop"
        : "Playing · Tap again to stop";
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

export function narrationButton(language: Language, message: string) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "listen read-aloud";
  button.textContent = "Read aloud";
  button.title = "Read the reply with Scribe’s cloud voice";
  button.onclick = () => {
    const parts = portions(message).flatMap((part) =>
      part.example ? [part] : narrationChunks(part.phrase).map((phrase) => ({ phrase, example: false })),
    );
    void playClips(button, parts, speaker, language);
  };
  return button;
}

export function renderExamples(body: HTMLElement, language: Language, message: string) {
  // Only marked examples get inline pronunciation buttons.
  for (const [index, part] of message.split(/«([^«»\n]{1,300})»/g).entries()) {
    if (index % 2 === 0) {
      body.append(part);
      continue;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "example listen";
    button.lang = { norse: "non", farsi: "fa", latin: "la" }[language];
    button.dir = "auto";
    button.textContent = part;
    button.setAttribute("aria-label", "Hear " + part);
    button.onclick = () => play(button, language, part);
    body.append(button);
  }
}
