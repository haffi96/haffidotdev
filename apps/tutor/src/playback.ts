import { type Language, languages } from "./languages";
import { type Engine, synthesize } from "./synthesis";

const status = document.getElementById("status")!;
const speed = document.getElementById("speed")!;
let slow = false;
let context: AudioContext | undefined;
let current: { button: HTMLButtonElement; source?: AudioBufferSourceNode } | undefined;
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
  mode.title = "Pronunciation voice · " + option.querySelector("small")!.textContent;
  mode.setAttribute("aria-label", "Pronunciation voice, " + label);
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

export function stop() {
  if (!current) return;
  current.button.removeAttribute("data-playing");
  current.button.removeAttribute("aria-pressed");
  cancel?.();
  current.source?.stop();
  current = undefined;
  status.textContent = "";
}

speed.onclick = () => {
  stop();
  slow = !slow;
  speed.setAttribute("aria-pressed", String(slow));
  speed.textContent = slow ? "Slow" : "Normal";
};

export async function play(button: HTMLButtonElement, language: Language, phrase: string) {
  const toggle = current?.button === button;
  stop();
  if (toggle) return;
  if (!/\p{L}/u.test(phrase) || phrase.length > 300) {
    status.textContent = "Type or select a phrase of up to 300 characters to hear it.";
    return;
  }

  const active: NonNullable<typeof current> = { button };
  current = active;
  button.dataset.playing = "loading";
  button.setAttribute("aria-pressed", "true");
  status.textContent = "Preparing pronunciation…";
  try {
    // Unlock playback on the original tap, before downloading speech data on mobile.
    context ??= new AudioContext();
    await context.resume();
    if (active !== current) return;
    let clip: AudioBuffer | undefined;
    const neural = mode.value !== "basic";
    if (neural) {
      try {
        clip = await naturalVoice(context, language, phrase, slow);
      } catch {
        if (active !== current) return;
        status.textContent = "Neural voice unavailable. Loading basic voice…";
      }
    }
    const fallback = neural && !clip;
    clip ??= await context.decodeAudioData(await audio(language, phrase, slow));
    if (active !== current) return;
    const source = context.createBufferSource();
    active.source = source;
    source.buffer = clip;
    source.connect(context.destination);
    source.onended = () => {
      if (current === active) stop();
    };
    source.start();
    button.dataset.playing = "playing";
    status.textContent = fallback
      ? "Playing basic voice · Tap again to stop"
      : "Playing · Tap again to stop";
  } catch {
    if (current !== active) return;
    stop();
    status.textContent = "Audio unavailable. Check your connection or try a shorter phrase.";
  }
}

export function renderExamples(body: HTMLElement, language: Language, message: string) {
  // Only explicitly marked target phrases are read aloud. Keep the rest as plain text.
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
