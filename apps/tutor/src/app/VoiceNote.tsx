import { createSignal, For, onSettled, Show } from "solid-js";
import type { VoiceNote as Note } from "../languages";
import { stop } from "./playback";
import { cachedPeaks, claimPlayback, findRecording, releasePlayback, savePeaks } from "./recordings";

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

// Use the recorded signal for the waveform, including quieter syllables.
async function waveform(blob: Blob) {
  const pcm = new Int16Array(await blob.arrayBuffer(), 44);
  const count = 25;
  return Array.from({ length: count }, (_, i) => {
    let peak = 0;
    for (let j = Math.floor((i * pcm.length) / count); j < ((i + 1) * pcm.length) / count; j++)
      peak = Math.max(peak, Math.abs(pcm[j]!));
    return Math.max(3, 22 * Math.sqrt(peak / 32768)) + "px";
  });
}

export function VoiceNote(props: { note: Note; session: string; pending?: Blob }) {
  const [ready, setReady] = createSignal(false);
  const [missing, setMissing] = createSignal(false);
  const [bars, setBars] = createSignal<string[]>([]);
  const [at, setAt] = createSignal(0);
  const [playing, setPlaying] = createSignal(false);
  let blob: Blob | undefined;
  let audio: HTMLAudioElement | undefined;

  function reset() {
    if (audio) {
      audio.onended = audio.ontimeupdate = audio.onpause = null;
      audio.pause();
      URL.revokeObjectURL(audio.src);
      audio = undefined;
    }
    releasePlayback(reset);
    setAt(0);
    setPlaying(false);
  }

  onSettled(() => {
    let mounted = true;
    void (async () => {
      try {
        blob = props.pending ?? (await findRecording(props.session, props.note.id));
        if (!mounted) return;
        if (!blob) return setMissing(true);
        setReady(true);
        const existing = cachedPeaks(props.session, props.note.id);
        if (existing) {
          setBars(existing);
        } else {
          const shape = await waveform(blob);
          savePeaks(props.session, props.note.id, shape);
          if (mounted) setBars(shape);
        }
      } catch {
        if (mounted) setMissing(true);
      }
    })();
    return () => {
      mounted = false;
      reset();
    };
  });

  function toggle() {
    if (audio && !audio.paused) {
      audio.pause();
      setAt(audio.currentTime);
      return;
    }
    if (!audio) {
      const start = at();
      stop();
      claimPlayback(reset);
      const source = new Audio(URL.createObjectURL(blob!));
      audio = source;
      source.currentTime = start;
      source.onended = reset;
      source.onpause = () => setPlaying(false);
      source.ontimeupdate = () => setAt(source.currentTime);
    }
    setPlaying(true);
    const source = audio;
    void source.play().catch(() => {
      if (source !== audio || (source.paused && !source.error)) return;
      reset();
      setMissing(true);
    });
  }

  return (
    <div class="voice-message">
      <div class="voice-row">
        <Show when={!missing()} fallback="Recording unavailable in this browser">
          <button
            type="button"
            class={{ playing: playing() }}
            aria-label={(playing() ? "Pause" : "Play") + " voice message"}
            disabled={!ready()}
            onClick={toggle}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
              <path d="M7 4l13 8-13 8Z" />
              <path d="M6 5h4v14H6zm8 0h4v14h-4z" />
            </svg>
          </button>
          <div class="voice-track">
            <div aria-hidden="true">
              <For each={bars()}>
                {(height, i) => (
                  <i style={{ height }} class={{ played: i() < (bars().length * at()) / props.note.seconds }} />
                )}
              </For>
            </div>
            <input
              type="range"
              aria-label="Seek in voice message"
              aria-valuetext={clock(at()) + " of " + clock(Math.ceil(props.note.seconds))}
              min="0"
              max={String(props.note.seconds)}
              step="0.01"
              disabled={!ready()}
              value={String(at())}
              onInput={(event) => {
                const position = event.currentTarget.valueAsNumber;
                if (audio) audio.currentTime = position;
                setAt(position);
              }}
            />
          </div>
          <time>{clock(Math.ceil(props.note.seconds - at()))}</time>
        </Show>
      </div>
      <Show when={props.note.transcript}>
        <details>
          <summary title="Transcript" aria-label="Transcript">
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              stroke="currentColor"
              fill="none"
              stroke-width="1.8"
              stroke-linecap="round"
            >
              <path d="M4 6h16M4 12h16M4 18h9" />
            </svg>
          </summary>
          <p dir="auto">{props.note.transcript}</p>
        </details>
      </Show>
    </div>
  );
}
