import { createSignal, For, onSettled, Show } from "solid-js";
import { audioSession } from "@haffi/engine/audio/sound";
import { CAST, RIDER_IDS, type RiderId } from "@haffi/engine/rider/cast";
import { readCareer, saveCareer } from "../career.ts";
import { gates, LENGTH } from "../kayak/course.ts";
import { controls } from "../kayak/input.ts";
import type { KayakFrame, KayakInput } from "../kayak/physics.ts";
import { archive, type Run } from "../kayak/replay.ts";
import { launch, type Mode, type Session, type Update } from "../kayak/session.ts";
import { riverMix } from "../kayak/sound.ts";
import { challenges, clock, scoreRun } from "../kayak/trial.ts";
import { readSeat, saveSeat, SEAT_NAMES, type Seat } from "../play/seat.ts";
import "./kayak.css";

const course = "cascade-v1";
const touch = matchMedia("(pointer: coarse)").matches;
function setting(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function remember(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Session only. */ }
}

export function Kayak() {
  let holder!: HTMLDivElement;
  let rules!: HTMLDialogElement;
  let session: Session | undefined;
  let closed = false;
  const audio = audioSession(riverMix);
  const [mode, setMode] = createSignal<Mode>("menu");
  const [busy, setBusy] = createSignal(true);
  const [error, setError] = createSignal("");
  const [rider, setRider] = createSignal<RiderId>(RIDER_IDS.find(id => id === setting("rider")) ?? "woman");
  const [sound, setSound] = createSignal(setting("kayak.sound") !== "off");
  const [seat, setSeat] = createSignal<Seat>(readSeat());
  const [paused, setPaused] = createSignal(false);
  const [frame, setFrame] = createSignal<KayakFrame>();
  const [best, setBest] = createSignal<Run>();
  const [last, setLast] = createSignal<Run>();
  const [ghost, setGhost] = createSignal(setting("kayak.ghost") !== "off");
  const [saved, setSaved] = createSignal(true);
  const [stars, setStars] = createSignal(readCareer().stars);
  const [earned, setEarned] = createSignal(0);
  const [record, setRecord] = createSignal(false);
  const [held, setHeld] = createSignal<KayakInput>();
  const [feedback, setFeedback] = createSignal("");
  let flash = 0;
  const input = controls(keys => {
    setHeld(keys);
    session?.send({ type: "input", keys });
  });
  const active = () => mode() === "race" || mode() === "replay";
  const pause = (on: boolean) => {
    input.clear();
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
  let previous: KayakFrame | undefined;
  const receive = (e: Update) => {
    if (closed) return;
    if (e.type === "failed") {
      console.error(e.message);
      audio.stop();
      return setError("Kayak needs WebGPU. Try reloading in an up-to-date browser.");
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
      input.clear();
      if (mode() === "replay") {
        setRecord(false);
        setEarned(0);
        return setMode("finish");
      }
      const career = readCareer();
      setEarned(scoreRun(career, f).length);
      setStars([...career.stars]);
      saveCareer(career);
      setRecord(!best() || best()!.time > f.elapsed + f.penalty);
      setLast(e.run);
      if (e.run) void save(e.run);
      setMode("finish");
      return;
    }
    audio.update(f);
    if (previous && f.nextGate > previous.nextGate) {
      setFeedback(f.passed > previous.passed ? "Gate clear" : "Missed gate · +2s");
      clearTimeout(flash);
      flash = window.setTimeout(() => setFeedback(""), 1050);
    }
    previous = f;
  };

  const change = (next: Mode, run?: Run) => {
    if (!session || busy()) return;
    input.clear();
    clearTimeout(flash);
    previous = undefined;
    setFeedback("");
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
    remember("kayak.sound", next ? "on" : "off");
    if (next && active() && !paused()) audio.start();
    else audio.stop();
  };
  onSettled(() => {
    document.title = "Cascade Gorge · Kayak";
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
      if (e.code === "KeyC") {
        if (e.type === "keydown" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) look();
        return;
      }
      if (mode() === "race" && !paused()) input.key(e);
    };
    const hide = () => {
      if (document.hidden && active()) pause(true);
      else if (!active()) session?.send({ type: "pause", on: document.hidden });
    };
    addEventListener("keydown", key);
    addEventListener("keyup", key);
    addEventListener("blur", input.clear);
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
      removeEventListener("keyup", key);
      removeEventListener("blur", input.clear);
      document.removeEventListener("visibilitychange", hide);
      audio.stop();
      session?.stop();
    };
  });

  const blade = (key: keyof KayakInput, name: string) => (
    <button type="button" class={["blade", key]} aria-pressed={held()?.[key] ? "true" : "false"}
      onPointerDown={e => input.pointer(e.currentTarget, e.pointerId, key)}
      onLostPointerCapture={e => input.release(e.pointerId)}
      onPointerUp={e => input.release(e.pointerId)} onPointerCancel={e => input.release(e.pointerId)}>
      {key === "roll" && frame()?.capsized ? "Recover" : name}
    </button>
  );
  const goals = () => <ul class="mt-3 text-sm">
    <For each={challenges}>{g => <li class="py-1">
      <span class="mr-2 text-marigold">{stars().includes(g.id) ? "★" : "☆"}</span>{g.objective}
    </li>}</For>
  </ul>;
  const viewButton = (name = "") => <button class={name} title="Switch view (C)" onClick={e => { look(); e.currentTarget.blur(); }}>{SEAT_NAMES[seat()]}</button>;
  const time = () => (frame()?.elapsed ?? 0) + (frame()?.penalty ?? 0);
  return <main class="kayak fixed inset-0 isolate select-none overflow-hidden">
    <div ref={holder} class="absolute inset-0 -z-10" />
    <Show when={busy() && !error()}><img src="/kayak.jpg" alt="" class="absolute inset-0 -z-10 size-full object-cover opacity-70" /></Show>
    <Show when={!error()} fallback={<div class="river-modal"><p role="alert">{error()}</p><a href="/">All games</a></div>}>
      <Show when={mode() === "menu"}>
        <header class="river-top">
          <a href="/">All games</a>
          {viewButton()}
          <button onClick={toggleAudio}>Sound {sound() ? "on" : "off"}</button>
        </header>
        <section class="river-menu shade">
          <div>
            <p class="text-sm font-bold text-marigold">Kayak · {LENGTH} m · {gates.length} gates</p>
            <h1 class="display">Cascade Gorge</h1>
            <div class="mt-3 flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <button aria-label="Previous rider" disabled={busy()} onClick={() => choose(-1)}>‹</button>
                <strong class="w-14 text-center">{CAST[rider()].name}</strong>
                <button aria-label="Next rider" disabled={busy()} onClick={() => choose(1)}>›</button>
              </div>
              <button onClick={() => rules.showModal()}>How to play</button>
            </div>
            <Show when={best()}>{b => <div class="mt-2 flex justify-between gap-2">
              <button disabled={busy()} onClick={() => change("replay", b())}>Replay · {clock(b().time)}</button>
              <button aria-pressed={ghost() ? "true" : "false"} onClick={() => {
                remember("kayak.ghost", ghost() ? "off" : "on"); setGhost(v => !v);
              }}>Ghost {ghost() ? "on" : "off"}</button>
            </div>}</Show>
            <button class="primary display mt-3" disabled={busy()} onClick={() => change("race")}>{busy() ? "Loading…" : "Start time trial"}</button>
          </div>
        </section>
      </Show>
      <Show when={active() && !busy()}>
        <header class="river-top">
          <button onClick={() => pause(true)}>Pause</button>
          <div class="text-center tabular-nums">
            <strong>{clock(time())}</strong>
            <Show when={frame()?.penalty}><span class="ml-1 text-marigold">+{frame()?.penalty}s</span></Show>
          </div>
          <span>{frame()?.passed ?? 0}/{gates.length} gates</span>
        </header>
        <progress class="river-progress" value={frame()?.position[2] ?? 0} max={LENGTH} aria-label="Distance" />
        <Show when={!paused()}>{viewButton("river-view")}</Show>
        <Show when={!paused() && mode() === "race"} fallback={
          <Show when={!paused()}><section class="river-replay">
            <button onClick={() => change("menu")}>End replay</button>
            <input type="range" min={0} max={last()?.take.duration} step="0.05" aria-label="Replay time" value={frame()?.elapsed ?? 0}
              onInput={e => session?.send({ type: "seek", seconds: e.currentTarget.valueAsNumber })} />
          </section></Show>
        }>
          <div class="river-hint" role="status">
            {frame()?.capsized ? "Capsized · Tap Recover or Space" : feedback() || ((frame()?.elapsed ?? 0) < 5
              ? touch ? "Hold both blades to paddle straight" : "Hold ↑ to paddle · A / D to stroke" : "")}
          </div>
          <div class="blades play">
            {blade("left", "Left")}
            <div>{blade("back", "Brake")}{blade("roll", "Roll")}</div>
            {blade("right", "Right")}
          </div>
        </Show>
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
          <p class="text-marigold">{record() ? "Personal best" : "Cascade Gorge"} · {frame()?.passed}/{gates.length} gates</p>
          <h2 class="display my-2 text-6xl">{clock(time())}</h2>
          <p class="text-sm">{clock(frame()?.elapsed ?? 0)} on the water · {frame()?.penalty}s penalty</p>
          {goals()}
          <Show when={earned()}><p class="text-marigold">★ {earned()} earned</p></Show>
          <Show when={!saved()}><p>Replay storage is unavailable on this device.</p></Show>
          <button class="primary display mt-4" onClick={() => change("race")}>Race again</button>
          <Show when={last()}>{run => <button onClick={() => change("replay", run())}>Replay</button>}</Show>
          <button onClick={() => change("menu")}>Back to river</button>
        </div></section>
      </Show>
    </Show>
    <dialog ref={rules} class="logbook" aria-label="How to play Kayak">
      <h2 class="display pt-6 text-4xl">Run the rapids</h2>
      <p class="mt-4">Pass between the flags. Hold both blades or ↑ to go straight. The left blade (A) turns you right. The right blade (D) turns you left.</p>
      <p class="mt-3">Brake (↓) paddles backwards. Roll (Space) rights the boat after a capsize. Each missed gate costs 2 seconds and each capsize costs 3.</p>
      <p class="mt-3">The view button (C) changes between watching from behind the boat and seeing through the paddler's own eyes.</p>
      {goals()}
      <button class="primary display mt-4" onClick={() => rules.close()}>Got it</button>
    </dialog>
  </main>;
}
