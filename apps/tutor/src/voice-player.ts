import type { VoiceNote } from "./languages";

// The lesson stores the transcript and an opaque ID. Audio stays in the
// browser's Cache Storage after processing and is never fetched by URL.
const memory = new Map<string, Blob>();
const key = (session: string, id: string) => "/voice-notes/" + session + "/" + id;
const cache = () => caches.open("scribe-voice-notes");

export async function saveRecording(session: string, id: string, audio: Blob) {
  const path = key(session, id);
  try {
    await (await cache()).put(path, new Response(audio));
    return true;
  } catch {
    memory.set(path, audio);
    return false;
  }
}

export async function forgetRecordings(session: string) {
  const prefix = key(session, "");
  for (const path of memory.keys()) if (path.startsWith(prefix)) memory.delete(path);
  try {
    const store = await cache();
    for (const request of await store.keys()) {
      if (new URL(request.url).pathname.startsWith(prefix)) await store.delete(request);
    }
  } catch {
    // Storage may be disabled in this browser.
  }
}

let release: (() => void) | undefined;
export function stopRecordingPlayback() {
  release?.();
}

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

export function voicePlayer(session: string, note: VoiceNote, stop: () => void, pending?: Blob) {
  const player = document.createElement("div");
  player.className = "voice-message";
  player.innerHTML = `<div class="voice-row">
    <button type="button" aria-label="Play voice message" disabled>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
        <path d="M7 4l13 8-13 8Z"/><path d="M6 5h4v14H6zm8 0h4v14h-4z"/>
      </svg>
    </button>
    <div class="voice-track">
      <div aria-hidden="true"></div>
      <input type="range" aria-label="Seek in voice message" min="0" value="0" step="0.01" disabled>
    </div>
    <time></time></div>`;
  const button = player.querySelector("button")!;
  const slider = player.querySelector("input")!;
  const bars = player.querySelector<HTMLElement>(".voice-track div")!;
  const time = player.querySelector("time")!;
  const duration = clock(Math.ceil(note.seconds));
  time.textContent = duration;
  slider.max = String(note.seconds);
  if (note.transcript) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.title = "Transcript";
    summary.setAttribute("aria-label", "Transcript");
    summary.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round">
      <path d="M4 6h16M4 12h16M4 18h9"/>
    </svg>`;
    const transcript = document.createElement("p");
    transcript.dir = "auto";
    transcript.textContent = note.transcript;
    details.append(summary, transcript);
    player.append(details);
  }
  let audio: HTMLAudioElement | undefined;
  function progress(at: number) {
    slider.value = String(at);
    Array.from(bars.children).forEach((bar, index) =>
      bar.classList.toggle("played", index < (bars.childElementCount * at) / note.seconds),
    );
    time.textContent = clock(Math.ceil(note.seconds - at));
    slider.setAttribute("aria-valuetext", clock(at) + " of " + duration);
  }
  function playing(active: boolean) {
    button.classList.toggle("playing", active);
    button.setAttribute("aria-label", (active ? "Pause" : "Play") + " voice message");
  }
  function reset() {
    if (audio) {
      audio.onended = audio.ontimeupdate = audio.onpause = null;
      audio.pause();
      URL.revokeObjectURL(audio.src);
      audio = undefined;
    }
    release = undefined;
    progress(0);
    playing(false);
  }
  function unavailable() {
    player.firstElementChild!.textContent = "Recording unavailable in this browser";
  }
  function load(blob: Blob) {
    if (!player.isConnected) return;
    button.disabled = slider.disabled = false;
    progress(0);
    slider.oninput = () => {
      if (audio) audio.currentTime = slider.valueAsNumber;
      progress(slider.valueAsNumber);
    };
    button.onclick = () => {
      if (audio && !audio.paused) {
        audio.pause();
        progress(audio.currentTime);
        return;
      }
      if (!audio) {
        stop();
        release = reset;
        audio = new Audio(URL.createObjectURL(blob));
        audio.currentTime = slider.valueAsNumber;
        audio.onended = reset;
        audio.onpause = () => playing(false);
        audio.ontimeupdate = () => progress(audio!.currentTime);
      }
      playing(true);
      const source = audio;
      void source.play().catch(() => {
        if (source !== audio || (source.paused && !source.error)) return;
        reset();
        unavailable();
      });
    };
    // Use the recorded signal for the waveform, including quieter syllables.
    void blob.arrayBuffer().then((data) => {
      const pcm = new Int16Array(data, 44);
      const count = 25;
      for (let i = 0; i < count; i++) {
        let peak = 0;
        for (let j = Math.floor((i * pcm.length) / count); j < ((i + 1) * pcm.length) / count; j++)
          peak = Math.max(peak, Math.abs(pcm[j]!));
        const bar = document.createElement("i");
        bar.style.height = Math.max(3, 22 * Math.sqrt(peak / 32768)) + "px";
        bars.append(bar);
      }
    });
  }
  async function restore() {
    const path = key(session, note.id);
    let blob = pending ?? memory.get(path);
    if (!blob) {
      const store = await cache();
      const response = await store.match(path);
      blob = await response?.blob();
    }
    if (blob) load(blob);
    else unavailable();
  }
  queueMicrotask(() => void restore().catch(unavailable));
  return player;
}
