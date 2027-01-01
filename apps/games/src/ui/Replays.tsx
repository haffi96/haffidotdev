import { createSignal, For, onSettled, Show } from "solid-js";
import { canRecord, captureClip } from "@haffi/engine/clip";
import { replayStore } from "@haffi/engine/replayStore";
import type { Session } from "../play/host.ts";
import type { GameEvent } from "../play/messages.ts";
import { BREAK_INFO, type BreakName } from "../surf/location.ts";
import { ANGLES, beats, validRide, type Angle, type BestRide, type ReplayAction, type ReplaySettings } from "../surf/replay.ts";
import { surfMix } from "../surf/sound.ts";

const archive = replayStore<BestRide>("surf-v1", validRide,
  (ride, best) => beats(ride.score, ride.barrel, ride.take.duration + ride.take.start, best));

const ghostKey = "surf.ghost";
const control = "min-h-11 bg-cream/15 px-3 text-sm font-semibold hover:bg-cream/25 disabled:opacity-60";
const saveFile = (file: File) => {
  const link = document.createElement("a");
  link.download = file.name;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
};

export const createReplays = (session: () => Session | undefined, holder: () => HTMLElement, spot: () => BreakName, sound: () => boolean) => {
  const [best, setBest] = createSignal<BestRide>();
  const [active, setActive] = createSignal(false);
  const [cinema, setCinema] = createSignal(false);
  const [readyFrame, setReadyFrame] = createSignal(false);
  const [ghost, setGhost] = createSignal(false);
  const [angle, setAngle] = createSignal<Angle>("Director");
  const [rate, setRate] = createSignal(1);
  const [time, setTime] = createSignal(0);
  const [paused, setPaused] = createSignal(false);
  const [notice, setNotice] = createSignal("");
  const [failed, setFailed] = createSignal(false);
  const [file, setFile] = createSignal<File>();
  const [recording, setRecording] = createSignal(false);
  let generation = 0;
  let clipId = 0;
  let stopRecording: (() => void) | undefined;
  let timer = 0;
  let audio: AudioContext | undefined;
  let mix: ReturnType<typeof surfMix> | undefined;
  let destination: MediaStreamAudioDestinationNode | undefined;
  const send = (action: ReplayAction) => session()?.send({ type: "replay", action });
  const duration = () => best()?.take.duration ?? 0;
  const finished = () => time() >= duration();
  // Solid batches writes. Send the requested values directly to the worker
  // so it never receives the previous slider, camera or pause state.
  const update = (change: Partial<ReplaySettings> = {}) => {
    const settings = { paused: paused(), rate: rate(), angle: angle(), ...change };
    setAngle(settings.angle);
    setRate(settings.rate);
    setPaused(settings.paused);
    if (settings.seek !== undefined) setTime(settings.seek);
    send({ type: "control", settings });
  };

  const cancel = () => {
    clipId++;
    clearTimeout(timer);
    stopRecording?.();
    stopRecording = undefined;
    setRecording(false);
  };
  const reset = () => {
    generation++;
    cancel();
    setActive(false);
    setBest(undefined);
    setFile(undefined);
    setNotice("");
    if (audio) void audio.close().catch(() => {});
    audio = mix = destination = undefined;
  };
  const restore = async (ride?: BestRide) => {
    const id = generation;
    const result = await archive(spot(), ride);
    if (id !== generation || !result.best) return;
    if (result.best !== best()) {
      setBest(result.best);
      send({ type: "restore", ride: result.best });
    }
    if (!result.saved) setNotice("Storage unavailable. This replay lasts until you leave Surf.");
  };
  const ready = () => {
    let on = ghost();
    try { on = localStorage.getItem(ghostKey) === "yes"; } catch { /* Keep this visit's choice. */ }
    setGhost(on);
    send({ type: "ghost", on });
    void restore();
  };
  const open = () => {
    setActive(true);
    setReadyFrame(false);
    setFailed(false);
    setCinema(false);
    setTime(0);
    setPaused(false);
    setRate(1);
    setAngle("Director");
    if (sound()) {
      try {
        audio = new AudioContext();
        const bus = audio.createGain();
        bus.connect(audio.destination);
        destination = audio.createMediaStreamDestination();
        bus.connect(destination);
        mix = surfMix(audio, bus);
        void audio.resume().catch(() => {});
      } catch { /* Video and replays still work without sound. */ }
    }
    send({ type: "open" });
  };
  const close = () => {
    send({ type: "close" });
    cancel();
    setActive(false);
    setFile(undefined);
    if (audio) void audio.close().catch(() => {});
    audio = mix = destination = undefined;
  };
  const cut = () => {
    const canvas = holder().querySelector("canvas");
    if (!canvas) return;
    setNotice("");
    setFile(undefined);
    const id = ++clipId;
    try {
      stopRecording = captureClip(canvas, destination?.stream, "surf-" + spot(), result => {
        if (id !== clipId) return;
        clearTimeout(timer);
        stopRecording = undefined;
        setRecording(false);
        if (!result) setNotice("The browser could not encode the video.");
        else setFile(result);
      });
      setRecording(true);
      // Bound wall time too, even if a device stops rendering altogether.
      timer = window.setTimeout(() => {
        cancel();
        setNotice("Recording timed out. Try a lower detail setting.");
      }, 25_000);
      update({ seek: finished() ? 0 : time(), paused: false, clip: true });
    } catch { setNotice("This browser cannot record this canvas."); }
  };
  const share = async (clip: File) => {
    if (!navigator.canShare?.({ files: [clip] })) return saveFile(clip);
    try { await navigator.share({ files: [clip], title: BREAK_INFO[spot()].name }); }
    catch (e) { if (!(e instanceof DOMException && e.name === "AbortError")) saveFile(clip); }
  };
  const hear = (event: GameEvent) => {
    if (event.type === "lost") reset();
    if (event.type === "bestRide") {
      setBest(event.ride);
      void restore(event.ride);
    }
    if (event.type === "replayFailed") {
      if (event.ghost) setGhost(false);
      else setFailed(true);
      setNotice("Could not load the saved rider. Check your connection.");
    }
    if (!active() || event.type !== "playhead") return;
    if (!readyFrame()) setReadyFrame(true);
    setTime(event.time);
    setPaused(event.paused);
    if (event.paused && event.time >= duration()) setCinema(false);
    if (event.paused && event.clip && recording()) stopRecording?.();
    if (event.paused || document.hidden) {
      if (audio?.state === "running") void audio.suspend().catch(() => {});
    } else {
      if (audio?.state === "suspended") void audio.resume().catch(() => {});
      mix?.(event.sound);
    }
  };

  onSettled(() => {
    const hide = () => {
      if (!document.hidden || !active()) return;
      if (recording()) {
        cancel();
        setNotice("Stay on this page while recording.");
      }
      if (audio) void audio.suspend().catch(() => {});
      update({ paused: true });
    };
    const key = (e: KeyboardEvent) => { if (active() && e.code === "Escape") close(); };
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("keydown", key);
      reset();
    };
  });

  const Button = (props: { class: string }) => (
    <Show when={best()}>
      <button type="button" class={props.class} onClick={open}>Replay</button>
    </Show>
  );
  const Player = () => (
    <Show when={active()}>
      <section class="absolute inset-0 z-20 flex flex-col justify-between overflow-y-auto" aria-label="Best ride replay">
        <button class="absolute inset-0" type="button" disabled={!readyFrame() || recording()}
          aria-label={cinema() ? "Show replay controls" : "Hide replay controls"} onClick={() => setCinema(hidden => !hidden)} />
        <div hidden={cinema()} class="relative flex items-start justify-between gap-3 bg-gradient-to-b from-deep/85 to-transparent p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-6">
          <div>
            <h2 class="display text-3xl">{BREAK_INFO[spot()].name}</h2>
            <p class="mt-1 text-sm font-semibold tabular-nums text-marigold">Best ride · {best()?.score.toLocaleString("en")} pts</p>
            <Show when={best()?.take.start}><p class="text-xs">From {best()!.take.start.toFixed(1)} s into the ride</p></Show>
          </div>
          <button class={control} type="button" onClick={close}>Done</button>
        </div>
        <div hidden={cinema()} class="relative shade px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div class="mx-auto max-w-2xl">
            <Show when={notice()}><p class="mb-2 text-sm" role="status">{notice()}</p></Show>
            <Show when={readyFrame()} fallback={<Show when={!failed()}><p role="status">Loading replay…</p></Show>}>
              <Show when={!recording()} fallback={
                <div class="flex items-center justify-between">
                  <p class="font-semibold tabular-nums">Recording · {time().toFixed(1)} s</p>
                  <button type="button" class={control} onClick={() => { cancel(); update(); }}>Cancel</button>
                </div>
              }>
                <div class="flex items-center justify-between gap-2 text-sm font-medium">
                  <button type="button" class={control} aria-pressed={ghost() ? "true" : "false"} onClick={() => {
                    const on = !ghost();
                    setGhost(on);
                    try { localStorage.setItem(ghostKey, on ? "yes" : "no"); } catch { /* Session only. */ }
                    send({ type: "ghost", on });
                  }}>Ghost on rides · {ghost() ? "On" : "Off"}</button>
                  <span class="tabular-nums">{time().toFixed(1)} / {duration().toFixed(1)} s</span>
                </div>
                <input class="block h-11 w-full cursor-pointer accent-marigold" type="range" min="0" max={duration()} step="0.01"
                  aria-label="Replay time" value={time()} onInput={e => update({ seek: e.currentTarget.valueAsNumber, paused: true })} />
                <div class="flex flex-wrap items-center gap-1.5">
                  <button class={control} type="button" onClick={() => {
                    update({ paused: !paused() && !finished(), seek: finished() ? 0 : undefined });
                  }}>{finished() ? "Restart" : paused() ? "Play" : "Pause"}</button>
                  <select class={control} aria-label="Replay camera" value={angle()} onChange={e => {
                    update({ angle: e.currentTarget.value as Angle });
                  }}>
                    <For each={ANGLES}>{a => <option class="bg-deep" value={a}>{a}</option>}</For>
                  </select>
                  <select class={control} aria-label="Playback speed" value={rate()} onChange={e => {
                    update({ rate: Number(e.currentTarget.value) });
                  }}>
                    <For each={[1, 0.5, 0.25]}>{r => <option class="bg-deep" value={r}>{r}×</option>}</For>
                  </select>
                  <Show when={canRecord()} fallback={<p class="text-xs">Video export unavailable in this browser.</p>}>
                    <button class={control} type="button" onClick={cut}>Record clip</button>
                  </Show>
                  <Show when={file()}>{clip =>
                    <button type="button" class="min-h-11 bg-marigold px-4 text-sm font-bold text-deep" onClick={() => void share(clip())}>
                      {navigator.canShare?.({ files: [clip()] }) ? "Share" : "Download"}
                    </button>}
                  </Show>
                </div>
                <Show when={canRecord()}>
                  <p class="mt-2 text-xs text-cream/85">Record up to 10 seconds from the playhead at this speed.</p>
                </Show>
              </Show>
            </Show>
          </div>
        </div>
      </section>
    </Show>
  );
  return { Button, Player, active, ready, reset, hear };
};
