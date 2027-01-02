import { createSignal, For, onSettled, Show } from "solid-js";
import { audioSession } from "@haffi/engine/audio/sound";
import { CAST, RIDER_IDS, type RiderId } from "@haffi/engine/rider/cast";
import { readCareer, saveCareer } from "../career.ts";
import { clock } from "../play/clock.ts";
import { readSeat, saveSeat, SEAT_NAMES, type Seat } from "../play/seat.ts";
import type { SnowFrame } from "../snow/physics.ts";
import { gates, LENGTH } from "../snow/piste.ts";
import { launch, type Mode, type Session, type Update } from "../snow/session.ts";
import { mountainMix } from "../snow/sound.ts";
import { archive, type Run } from "../snow/tape.ts";
import { challenges, scoreRun } from "../snow/trial.ts";
import { listen } from "./input.ts";
import "./kayak.css";
import "./snow.css";

const course = "ravenhorn-v1";
const score = (n: number) => new Intl.NumberFormat("en").format(n);
const touch = matchMedia("(pointer: coarse)").matches;
function setting(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function remember(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Session only. */ }
}

export function Snow() {
  let holder!: HTMLDivElement;
  let pad!: HTMLDivElement;
  let jump!: HTMLButtonElement;
  let rules!: HTMLDialogElement;
  let session: Session | undefined;
  let closed = false;
  const audio = audioSession(mountainMix);
  const [mode, setMode] = createSignal<Mode>("menu");
  const [busy, setBusy] = createSignal(true);
  const [error, setError] = createSignal("");
  const [rider, setRider] = createSignal<RiderId>(RIDER_IDS.find(id => id === setting("rider")) ?? "woman");
  const [sound, setSound] = createSignal(setting("snow.sound") !== "off");
  const [seat, setSeat] = createSignal<Seat>(readSeat());
  const [paused, setPaused] = createSignal(false);
  const [frame, setFrame] = createSignal<SnowFrame>();
  const [best, setBest] = createSignal<Run>();
  const [last, setLast] = createSignal<Run>();
  const [ghost, setGhost] = createSignal(setting("snow.ghost") !== "off");
  const [saved, setSaved] = createSignal(true);
  const [stars, setStars] = createSignal(readCareer().stars);
  const [earned, setEarned] = createSignal(0);
  const [record, setRecord] = createSignal(false);
  const [played, setPlayed] = createSignal(0);
  const [feedback, setFeedback] = createSignal<{ text: string; points?: number }>();
  let flash = 0;
  const active = () => mode() === "race" || mode() === "replay";
  const pause = (on: boolean) => {
    setPaused(on);
    session?.send({ type: "pause", on });
    if (!on && sound()) audio.start();
    audio.pause(on);
  };
  const look = () => {
    const next = seat() === "chase" ? "first" : "chase";
    setSeat(next);
    saveSeat(next);
    session?.send({ type: "camera", seat: next });
  };
  const save = async (run?: Run) => {
    const result = await archive(course, run);
    if (closed) return;
    setBest(result.best);
    setSaved(result.saved);
  };
  let previous: SnowFrame | undefined;
  const receive = (e: Update) => {
    if (closed) return;
    if (e.type === "failed") {
      console.error(e.message);
      audio.stop();
      return setError("Snowboard needs WebGPU. Try reloading in an up-to-date browser.");
    }
    if (e.type === "ready") {
      setRider(e.rider);
      remember("rider", e.rider);
      setBusy(false);
      if (document.hidden && active()) pause(true);
      return;
    }
    const f = e.frame;
    setFrame(f);
    if (e.type === "finish") {
      audio.stop();
      if (mode() === "replay") {
        setRecord(false);
        setEarned(0);
        return setMode("finish");
      }
      const career = readCareer();
      setEarned(scoreRun(career, f).length);
      setStars([...career.stars]);
      saveCareer(career);
      setRecord(!best() || best()!.points < f.points);
      setLast(e.run);
      if (e.run) void save(e.run);
      setMode("finish");
      return;
    }
    setPlayed(e.clock);
    // After a jump along a replay, what happened in between is not news.
    if (!previous || Math.abs(f.elapsed - previous.elapsed - 0.5) > 0.5) { previous = f; audio.update(f); return; }
    audio.update(f);
    const say = (text: string, points?: number) => {
      setFeedback({ text, points });
      clearTimeout(flash);
      flash = window.setTimeout(() => setFeedback(undefined), points ? 1900 : 1050);
    };
    if (f.nextGate > previous.nextGate) say(f.passed > previous.passed ? "Gate clear" : "Missed gate");
    if (f.trick && f.trick.id !== previous.trick?.id) say(f.trick.clean ? f.trick.name : `${f.trick.name} · sketchy`, f.trick.points);
    if (f.falls > previous.falls) say("Wipeout");
    previous = f;
  };

  const change = (next: Mode, run?: Run) => {
    if (!session || busy()) return;
    clearTimeout(flash);
    previous = undefined;
    setFeedback(undefined);
    setFrame(undefined);
    setPaused(false);
    setBusy(true);
    setMode(next);
    if (next === "menu") {
      audio.stop();
      session.send({ type: "menu" });
    } else {
      if (sound()) audio.start();
      if (next === "replay" && run) {
        setLast(run);
        session.send({ type: "replay", run });
      } else session.send({ type: "race", ghost: ghost() ? best() : undefined });
    }
  };
  const choose = (delta: number) => {
    const id = RIDER_IDS[(RIDER_IDS.indexOf(rider()) + RIDER_IDS.length + delta) % RIDER_IDS.length]!;
    setBusy(true);
    session?.send({ type: "rider", id });
  };
  const toggleAudio = () => {
    const next = !sound();
    setSound(next);
    remember("snow.sound", next ? "on" : "off");
    if (next && active() && !paused()) audio.start();
    else audio.stop();
  };
  onSettled(() => {
    document.title = "Ravenhorn · Snowboard";
    const size = () => {
      const ratio = Math.min(2, devicePixelRatio);
      return { width: Math.max(1, Math.round(holder.clientWidth * ratio)), height: Math.max(1, Math.round(holder.clientHeight * ratio)) };
    };
    const resize = () => session?.send({ type: "resize", ...size() });
    const observer = new ResizeObserver(resize);
    observer.observe(holder);
    const key = (e: KeyboardEvent) => {
      if (!active() || busy()) return;
      if (e.code === "Escape" && e.type === "keydown" && !e.repeat) return pause(!paused());
      if (e.code === "KeyC" && e.type === "keydown" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) look();
    };
    const hide = () => {
      if (document.hidden && active()) pause(true);
      else if (!active()) session?.send({ type: "pause", on: document.hidden });
    };
    addEventListener("keydown", key);
    const still = listen(pad, jump, ({ steer, pace, press }) => {
      if (mode() === "race" && !paused()) session?.send({ type: "input", keys: { steer, pace, jump: press } });
    });
    document.addEventListener("visibilitychange", hide);
    void save();
    void launch(holder, { ...size(), rider: rider(), seat: seat(), mobile: touch, reduced: matchMedia("(prefers-reduced-motion: reduce)").matches }, receive)
      .then(s => {
        if (closed) return s.stop();
        session = s;
        resize();
      }).catch(err => receive({ type: "failed", message: String(err) }));
    return () => {
      closed = true;
      clearTimeout(flash);
      observer.disconnect();
      removeEventListener("keydown", key);
      still();
      document.removeEventListener("visibilitychange", hide);
      audio.stop();
      session?.stop();
    };
  });

  const goals = () => <ul class="mt-3 text-sm">
    <For each={challenges}>{g => <li class="py-1">
      <span class="mr-2 text-marigold">{stars().includes(g.id) ? "★" : "☆"}</span>{g.objective}
    </li>}</For>
  </ul>;
  // Space is the jump, so the button lets go of it.
  const viewButton = (name = "") => <button class={name} title="Switch view (C)" onClick={e => { look(); e.currentTarget.blur(); }}>{SEAT_NAMES[seat()]}</button>;
  const riding = () => mode() === "race" && !paused() && !busy();
  return <main class="kayak snow fixed inset-0 isolate select-none overflow-hidden">
    <div ref={holder} class="absolute inset-0 -z-10" />
    <div ref={pad} class="absolute inset-0 touch-none" aria-hidden="true" />
    <Show when={busy() && !error()}><img src="/snow.jpg" alt="" class="absolute inset-0 -z-10 size-full object-cover opacity-70" /></Show>
    <Show when={!error()} fallback={<div class="river-modal"><p role="alert">{error()}</p><a href="/">All games</a></div>}>
      <Show when={mode() === "menu"}>
        <header class="river-top">
          <a href="/">All games</a>
          {viewButton()}
          <button onClick={toggleAudio}>Sound {sound() ? "on" : "off"}</button>
        </header>
        <section class="river-menu shade">
          <div>
            <p class="text-sm font-bold text-marigold">Snowboard · {LENGTH} m · {gates.length} gates</p>
            <h1 class="display">Ravenhorn</h1>
            <div class="mt-3 flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <button aria-label="Previous rider" disabled={busy()} onClick={() => choose(-1)}>‹</button>
                <strong class="w-14 text-center">{CAST[rider()].name}</strong>
                <button aria-label="Next rider" disabled={busy()} onClick={() => choose(1)}>›</button>
              </div>
              <button onClick={() => rules.showModal()}>How to play</button>
            </div>
            <Show when={best()}>{b => <div class="mt-2 flex justify-between gap-2">
              <button disabled={busy()} onClick={() => change("replay", b())}>Replay · {score(b().points)}</button>
              <button aria-pressed={ghost() ? "true" : "false"} onClick={() => {
                remember("snow.ghost", ghost() ? "off" : "on"); setGhost(v => !v);
              }}>Ghost {ghost() ? "on" : "off"}</button>
            </div>}</Show>
            <button class="primary display mt-3" disabled={busy()} onClick={() => change("race")}>{busy() ? "Loading…" : "Drop in"}</button>
          </div>
        </section>
      </Show>
      <Show when={active() && !busy()}>
        <header class="river-top">
          <button onClick={() => pause(true)}>Pause</button>
          <div class="text-center tabular-nums">
            <strong>{score(frame()?.points ?? 0)}</strong> <span>{clock(frame()?.time ?? 0)}</span>
          </div>
          <span>{frame()?.passed ?? 0}/{gates.length} gates</span>
        </header>
        <progress class="river-progress" value={frame()?.position[2] ?? 0} max={LENGTH} aria-label="Distance" />
        <Show when={!paused()}>{viewButton("river-view")}</Show>
        <Show when={feedback()} fallback={<Show when={mode() === "race" && !paused() && (frame()?.elapsed ?? 0) < 6}>
          <p class="river-hint">{touch ? "Drag to carve · Hold Jump, let go at the lip" : "← → to carve · Hold Space, let go at the lip"}</p>
        </Show>}>{said => <p class="snow-said" role="status">
          <span class="display">{said().text}</span>
          <Show when={said().points}><strong class="display">+{score(said().points!)}</strong></Show>
        </p>}</Show>
        <Show when={!paused() && mode() === "replay"}><section class="river-replay">
          <button onClick={() => change("menu")}>End replay</button>
          <input type="range" min={0} max={(last()?.time ?? 0) + 4} step="0.05" aria-label="Replay time" value={played()}
            onInput={e => session?.send({ type: "seek", seconds: e.currentTarget.valueAsNumber })} />
        </section></Show>
      </Show>
      <Show when={paused() && active()}>
        <section class="river-modal"><div>
          <h2 class="display text-5xl">Paused</h2>
          <button class="primary display mt-5" onClick={() => pause(false)}>Resume</button>
          {viewButton()}
          <button onClick={toggleAudio}>Sound {sound() ? "on" : "off"}</button>
          <button onClick={() => change("menu")}>End session</button>
          {goals()}
        </div></section>
      </Show>
      <Show when={mode() === "finish"}>
        <section class="river-modal"><div>
          <p class="text-marigold">{record() ? "Personal best" : "Ravenhorn"} · {frame()?.passed}/{gates.length} gates</p>
          <h2 class="display my-2 text-6xl">{score(frame()?.points ?? 0)}</h2>
          <p class="text-sm">{clock(frame()?.time ?? 0)} on the run · {frame()?.falls || "No"} {frame()?.falls === 1 ? "fall" : "falls"}</p>
          {goals()}
          <Show when={earned()}><p class="text-marigold">★ {earned()} earned</p></Show>
          <Show when={!saved()}><p>Replay storage is unavailable on this device.</p></Show>
          <button class="primary display mt-4" onClick={() => change("race")}>Ride again</button>
          <Show when={last()}>{run => <button onClick={() => change("replay", run())}>Replay</button>}</Show>
          <button onClick={() => change("menu")}>Back to the top</button>
        </div></section>
      </Show>
    </Show>
    <button ref={jump} type="button" class={["snow-jump display", { off: !(touch && riding()) }]} tabindex="-1">Jump</button>
    <dialog ref={rules} class="logbook" aria-label="How to play Snowboard">
      <h2 class="display pt-6 text-4xl">Ride the Ravenhorn</h2>
      <p class="mt-4">{touch ? "Drag left or right to carve, up to tuck and down to brake. Hold Jump to crouch and let go at the lip." : "← → carve. ↑ tucks for speed, ↓ brakes. Hold Space to crouch and let go at the lip."}</p>
      <p class="mt-3">In the air, {touch ? "drag left or right" : "hold ← or →"} to spin and let go to line up the landing. {touch ? "Drag up for a method grab, down for an indy." : "↑ grabs a method, ↓ an indy."} Spin with a grab for the most points.</p>
      <p class="mt-3">Each gate is worth 150. Every second under 1:15 is worth 40.</p>
      <p class="mt-3">The view button{touch ? "" : " (C)"} changes between watching from behind and seeing through the rider's own eyes.</p>
      {goals()}
      <p class="mt-4 text-xs opacity-75">Motions and muscle data: Booca All Sports, <a class="underline" href="https://booca.org">booca.org</a>, <a class="underline" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, fitted to these riders.</p>
      <button class="primary display mt-4" onClick={() => rules.close()}>Got it</button>
    </dialog>
  </main>;
}
