import { readCareer } from "../career.ts";
import { SurfLog, challenges, completed } from "../surf/career.ts";
import { Logbook } from "./Logbook.tsx";
import { SPACING } from "@haffi/engine/surface/swell";
import { audioSession } from "@haffi/engine/audio/sound";
import { CAST, RIDER_IDS, type RiderId } from "@haffi/engine/rider/cast";
import { GEAR_UNLOCKS, type Gear } from "@haffi/engine/rider/gear";
import { Benchmark } from "@haffi/engine/gpu/benchmark";
import { levelFor } from "@haffi/engine/progress";
import { GearRoom, saveGear, readGear } from "./GearRoom.tsx";
import { createReplays } from "./Replays.tsx";
import { createSignal, For, onSettled, Show } from "solid-js";
import { startSession, type Session } from "../play/host.ts";
import type { GameEvent, QualityName, Stats } from "../play/messages.ts";
import { readSeat, saveSeat } from "../play/seat.ts";
import { CAMERAS } from "../surf/camera.ts";
import type { Cue } from "../surf/coach.ts";
import { BREAK_INFO, BREAKS, type BreakName } from "../surf/location.ts";
import { EMPTY_SCORE, type ScoreFrame } from "../surf/score.ts";
import { readBestScore, ScoreHud } from "./ScoreHud.tsx";
import type { OceanFrame } from "../surf/ocean.ts";
import type { Move } from "../surf/moves.ts";
import { surfMix } from "../surf/sound.ts";
import { listen } from "./input.ts";
import { HowToPlay, LessonCard } from "./Teach.tsx";

const QUALITIES: QualityName[] = ["low", "medium", "high"];
const CAMERA_NAMES: Record<(typeof CAMERAS)[number], string> = { chase: "Chase", first: "First person", ahead: "From ahead", beach: "From the water" };

const saved = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const value = localStorage.getItem(key) as T | null;
    return value && allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
};
const save = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private windows can refuse storage. The choice then lasts for this visit.
  }
};
const touch = matchMedia("(pointer: coarse)").matches;

const FALLS: Record<string, string> = { landing: "Let go sooner to line up the landing", lip: "Caught by the lip", nose: "Buried the nose", balance: "Lost balance" };

const describe = (m: Move) => {
  if (m.type === "air") return `${m.quality > 0.85 ? "Clean" : m.quality > 0.5 ? "Solid" : "Scrappy"} landing, ${m.seconds.toFixed(1)} seconds in the air`;
  if (m.type === "turn") return `${m.load.toFixed(1)} g`;
  return m.type === "barrel" ? `${m.seconds.toFixed(1)} seconds` : FALLS[m.cause] ?? "";
};

export const Surf = () => {
  const [state, setState] = createSignal<"loading" | "menu" | "playing" | "failed">("loading");
  const audio = audioSession(surfMix);
  const [sound, setSound] = createSignal(saved("surfSound", ["on", "off"], "on") === "on");
  const [problem, setProblem] = createSignal("");
  const [rider, setRider] = createSignal<RiderId>(saved("rider", RIDER_IDS, "woman"));
  const requested = new URLSearchParams(location.search).get("break") as BreakName;
  const [spot, setSpot] = createSignal<BreakName>(BREAKS.includes(requested) ? requested : saved("surfBreak", BREAKS, "bay"));
  if (BREAKS.includes(requested)) save("surfBreak", requested);
  const career = readCareer();
  const [stars, setStars] = createSignal(career.stars.length);
  const level = () => levelFor(stars());
  const [gear, setGear] = createSignal(readGear(level()));
  const [fitting, setFitting] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [gearError, setGearError] = createSignal("");
  const reward = () => {
    const next = GEAR_UNLOCKS.find(item => item.level > level());
    return next ? "Level " + next.level + " unlocks the " + next.name + " " + next.kind + "." : "All gear unlocked.";
  };
  const [logbook, setLogbook] = createSignal(false);
  const [notice, setNotice] = createSignal("");
  let log: SurfLog | undefined;
  let clearNotice = 0;
  const announce = (text: string) => {
    clearTimeout(clearNotice);
    setNotice(text);
    clearNotice = window.setTimeout(() => setNotice(""), 3000);
  };
  const beach = () => BREAK_INFO[spot()];
  const [score, setScore] = createSignal<ScoreFrame>(EMPTY_SCORE);
  const [record, setRecord] = createSignal(readBestScore());
  const [camera, setCamera] = createSignal<(typeof CAMERAS)[number]>(readSeat());
  const [quality, setQuality] = createSignal<QualityName>(saved("quality", QUALITIES, touch ? "medium" : "high"));
  const [stats, setStats] = createSignal<Stats>();
  const [readout, setReadout] = createSignal(new URLSearchParams(location.search).has("stats"));
  const [copied, setCopied] = createSignal("");
  const [cue, setCue] = createSignal<Cue>();
  const [help, setHelp] = createSignal(false);
  const [ocean, setOcean] = createSignal<OceanFrame>();
  const [returning, setReturning] = createSignal(false);
  const paddling = () => ocean()?.paddling;
  const [move, setMove] = createSignal<Move>();
  const [last, setLast] = createSignal(0);
  const [best, setBest] = createSignal(0);
  let holder!: HTMLDivElement;
  let pad!: HTMLDivElement;
  let jump!: HTMLDivElement;
  let fade = 0;
  let over = 0;
  let session: Session | undefined;
  const replay = createReplays(() => session, () => holder, spot, sound);
  let run = 0;
  let benchmark = new Benchmark();
  const [report, setReport] = createSignal(benchmark.report());
  const [loadMs, setLoadMs] = createSignal(0);

  /** Lessons speak for themselves, so the clock only joins them in the barrel. */
  const scored = () => {
    const now = cue()?.lesson;
    return !now || now === "barrel" || now === "over";
  };
  const size = () => {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    return { width: Math.max(1, Math.round(holder.clientWidth * ratio)), height: Math.max(1, Math.round(holder.clientHeight * ratio)) };
  };
  const heard = (e: GameEvent) => {
    replay.hear(e);
    if (e.type === "riderReady" || e.type === "riderFailed") {
      setBusy(false);
      setRider(e.id);
      setGear(e.gear);
      saveGear(e.id, e.gear);
      if (e.type === "riderFailed") {
        setGearError(e.message);
        if (!fitting()) announce(e.message);
      }
    }
    if (log && state() === "playing" && (e.type === "score" || e.type === "move" || e.type === "ocean")) {
      const earned = log.record(e, career);
      if (earned?.length) {
        const previous = levelFor(career.stars.length - earned.length);
        setStars(career.stars.length);
        const unlocked = GEAR_UNLOCKS.filter(item => item.level > previous && item.level <= levelFor(career.stars.length));
        announce(["★ " + earned.map(g => g.title).join(" · "), ...unlocked.map(i => i.name + " " + i.kind + " unlocked")].join(" · "));
      }
    }
    if (e.type === "barrelEntered" && state() === "playing" && !document.hidden) {
      benchmark.goal(performance.now());
      setReport(benchmark.report());
    }
    if (e.type === "returning") setReturning(true);
    if (e.type === "ocean" && state() === "playing") {
      if (e.frame.paddling) setReturning(false);
      if (e.frame.paddling && !paddling()) {
        setCue(undefined);
        setMove(undefined);
        setLast(0);
      }
      setOcean(e.frame);
    }
    if (e.type === "score") return setScore(e.score);
    if (e.type === "sound") return audio.update(e.frame);
    if (e.type === "stats") {
      setStats(e.stats);
      if (state() === "playing" && !document.hidden) {
        benchmark.sample(performance.now(), e.stats);
        setReport(benchmark.report());
      }
    }
    if (e.type === "ride" && state() === "playing") {
      setLast(e.barrel);
      setBest((b) => Math.max(b, e.barrel));
    }
    if (e.type === "move" && state() === "playing" && !(e.move.type === "turn" && e.move.name === "Bottom turn")) {
      setMove(e.move);
      clearTimeout(fade);
      fade = window.setTimeout(() => setMove(undefined), 2200);
    }
    if (e.type === "lesson" && state() === "playing") {
      setCue(e.cue);
      if (e.cue.lesson === "over") {
        save("taught", "yes");
        over = window.setTimeout(finish, 5000);
      }
    }
    if (e.type === "error") console.error(e.message);
    if (e.type === "lost") {
      replay.reset();
      setFitting(false);
      audio.stop();
      setProblem("The graphics driver stopped. Reload to carry on.");
      setState("failed");
    }
  };
  const open = async (selected = spot(), detail = quality()) => {
    replay.reset();
    setBusy(false);
    const mine = ++run;
    const startedAt = performance.now();
    benchmark = new Benchmark();
    setReport(benchmark.report());
    audio.stop();
    session?.stop();
    session = undefined;
    setState("loading");
    if (mine > 1) setReadout(false);
    setStats(undefined);
    document.title = BREAK_INFO[selected].name + " · Surf";
    try {
      const started = await startSession(holder, {
        rider: rider(), gear: gear(), quality: detail, breakName: selected, ...size(),
        reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      }, (event) => { if (mine === run) heard(event); });
      if (mine !== run) return started.stop();
      setLoadMs(Math.round(performance.now() - startedAt));
      session = started;
      replay.ready();
      session.send({ type: "resize", ...size() });
      setState("menu");
    } catch (error) {
      console.error(error);
      if (mine !== run) return;
      setProblem("gpu" in navigator
        ? "The game could not start its graphics. Close other heavy tabs, then reload."
        : "This game needs WebGPU, which this browser does not have. It works in up-to-date Chrome on Android and desktop, and in Safari on iOS 26 or later.");
      setState("failed");
    }
  };
  const finish = () => {
    clearTimeout(over);
    session?.send({ type: "teach", on: false });
    setCue(undefined);
  };
  const skip = () => {
    save("taught", "yes");
    finish();
  };
  const enableAudio = (on: boolean) => {
    if (!on) audio.stop();
    const enabled = on && audio.start();
    if (on && !enabled) setSound(false);
    session?.send({ type: "sound", on: enabled });
  };
  const toggleAudio = () => {
    const on = !sound();
    setSound(on);
    save("surfSound", on ? "on" : "off");
    if (state() === "playing") enableAudio(on);
  };
  const play = (teach: boolean, free = false) => {
    log = new SurfLog(spot());
    benchmark = new Benchmark(performance.now());
    setReport(benchmark.report());
    setNotice("");
    setReturning(false);
    setOcean(undefined);
    setState("playing");
    setStats(undefined);
    if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
    enableAudio(sound());
    setHelp(false);
    setReadout(false);
    clearTimeout(over);
    setCue(undefined);
    session?.send({ type: "teach", on: teach });
    session?.send({ type: "play", on: true, ocean: free });
    session?.send({ type: "camera", name: camera() });
    setScore(EMPTY_SCORE);
    setMove(undefined);
    setLast(0);
    setBest(0);
  };
  const leave = () => {
    enableAudio(false);
    finish();
    setRecord(readBestScore());
    session?.send({ type: "play", on: false });
    setState("menu");
  };
  const paddle = () => {
    finish();
    session?.send({ type: "paddle" });
    if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
  };
  const look = () => {
    // Out on the open sea there are two views: from behind, and through the rider's eyes.
    const at = paddling() || returning() ? +(camera() !== "first") : CAMERAS.indexOf(camera()) + 1;
    const name = CAMERAS[at % CAMERAS.length]!;
    setCamera(name);
    saveSeat(name === "first" ? "first" : "chase");
    session?.send({ type: "camera", name });
  };
  const choose = (id: RiderId, next: Gear) => {
    setGearError("");
    setBusy(true);
    setRider(id);
    setGear(next);
    session?.send({ type: "rider", id, gear: next });
  };
  const changeBreak = (next: BreakName) => {
    if (next === spot()) return;
    const url = new URL(location.href);
    url.searchParams.set("break", next);
    history.replaceState(null, "", url);
    setSpot(next);
    save("surfBreak", next);
    void open(next);
  };
  const copy = async () => {
    const s = stats();
    const { firstGoalSeconds: firstBarrelSeconds, ...sample } = report();
    const details = JSON.stringify({ ...s, loadMs: loadMs(), session: { ...sample, firstBarrelSeconds }, breakName: spot(), runs: session?.where, screen: [innerWidth, innerHeight, devicePixelRatio], browser: navigator.userAgent }, (_, v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v), 1);
    try {
      await navigator.clipboard.writeText(details);
      setCopied("Copied");
    } catch {
      setCopied("Could not copy");
    }
    setTimeout(() => setCopied(""), 2000);
  };

  onSettled(() => {
    void open();
    const watch = new ResizeObserver(() => session?.send({ type: "resize", ...size() }));
    watch.observe(holder);
    const quiet = listen(pad, jump, (controls) => state() === "playing" && session?.send({ type: "controls", controls }));
    const hide = () => {
      benchmark.pause();
      audio.pause(document.hidden);
      session?.send({ type: "pause", on: document.hidden });
    };
    const key = (e: KeyboardEvent) => {
      if (replay.active() || document.querySelector("dialog[open]")) return;
      if (e.code === "KeyM" && !e.repeat && !e.metaKey && !e.ctrlKey) toggleAudio();
      if (state() !== "playing") return;
      audio.resume();
      if (e.code === "KeyC" && !e.repeat) look();
      if (e.code === "KeyP" && !paddling()) paddle();
      if (e.code === "Escape") leave();
    };
    document.addEventListener("visibilitychange", hide);
    // A phone may require another gesture after an interruption.
    addEventListener("pointerup", audio.resume);
    addEventListener("keydown", key);
    return () => {
      run++;
      clearTimeout(over);
      clearTimeout(fade);
      clearTimeout(clearNotice);
      audio.stop();
      removeEventListener("pointerup", audio.resume);
      session?.stop();
      watch.disconnect();
      quiet();
      document.removeEventListener("visibilitychange", hide);
      removeEventListener("keydown", key);
    };
  });

  const button = "min-h-11 bg-deep/55 px-2 text-xs min-[390px]:px-3 min-[390px]:text-sm sm:px-4 font-medium backdrop-blur-sm transition-colors hover:bg-deep/80";
  return (
    <main class="fixed inset-0 select-none overflow-hidden">
      <div ref={holder} class={["absolute inset-0", fitting() && "gear-viewport"]} />
      <div ref={pad} class="play absolute inset-0" />
      <div
        ref={jump}
        aria-hidden="true"
        class={["play display absolute bottom-[max(2rem,env(safe-area-inset-bottom))] right-[max(1.5rem,env(safe-area-inset-right))] size-24 place-items-center rounded-full bg-coral/85 text-xl text-deep active:bg-marigold", state() === "playing" && !returning() && (touch || paddling()) ? "grid" : "hidden", paddling() && ocean()?.ready && "ring-4 ring-marigold"]}
      >
        {paddling() ? "Catch" : "Jump"}
      </div>

      <div hidden={replay.active() || fitting()} class="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 pt-[max(1rem,env(safe-area-inset-top))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] *:pointer-events-auto">
        <Show when={state() === "playing"} fallback={<a href="/" class={`${button} inline-flex items-center`}>All games</a>}>
          <button type="button" class={button} onClick={leave}>End session</button>
        </Show>
        <div class="flex gap-1 sm:gap-2">
          <button
            type="button" class={`${button} grid min-w-11 place-items-center`}
            aria-label="Game sound" aria-pressed={sound() ? "true" : "false"}
            title={sound() ? "Mute sound (M)" : "Enable sound (M)"} onClick={toggleAudio}
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">
              <path d="M11 4 5.5 9H2v6h3.5l5.5 5z" />
              <path d={sound() ? "M15 9a4.5 4.5 0 0 1 0 6 M18 5a9.5 9.5 0 0 1 0 14" : "M16 9l6 6m0-6-6 6"} />
            </svg>
          </button>
          <Show when={state() === "playing"}>
            <button type="button" class={button} onClick={e => { look(); e.currentTarget.blur(); }} title="Change camera (C)">{CAMERA_NAMES[paddling() && camera() !== "first" ? "chase" : camera()]}</button>
          </Show>
          <button type="button" class={button} aria-expanded={readout() ? "true" : "false"} onClick={() => setReadout((v) => !v)}>
            {stats() ? `${Math.round(stats()!.fps)} fps` : "Performance"}
          </button>
        </div>
      </div>

      <Show when={readout() && !replay.active() && !help() && !fitting()}>
        <section class="absolute z-10 right-4 top-20 max-h-[calc(100%-6rem)] overflow-y-auto w-60 bg-deep/80 p-4 text-sm backdrop-blur-sm sm:top-20" aria-label="Performance">
          <Show when={stats()} fallback={<p>Measuring…</p>}>
            {(s) => (
              <dl class="grid grid-cols-[1fr_auto] gap-y-1 tabular-nums">
                <dt>Slowest 5% of frames</dt><dd>{s().slowest.toFixed(1)} ms</dd>
                <dt>GPU</dt><dd>{s().gpu ? `${s().gpu.toFixed(1)} ms` : "not measured"}</dd>
                <dt>CPU</dt><dd>{s().cpu.toFixed(1)} ms</dd>
                <dt>Ready in</dt><dd>{(loadMs() / 1000).toFixed(1)} s</dd>
                <dt>Drawn at</dt><dd>{s().width} × {s().height}</dd>
              </dl>
            )}
          </Show>
          <Show when={report().latestMinute}>
            {last => <div class="mt-3 border-t border-cream/20 pt-2 text-xs tabular-nums">
              <p class="text-marigold">{report().sustained ? "10-minute sample complete" : Math.floor(report().seconds / 60) + "m " + report().seconds % 60 + "s played"}</p>
              <p>Opening · {Math.round(report().openingMinute!.fps)} fps · {Math.round(report().openingMinute!.scale * 100)}% scale</p>
              <p>Latest · {Math.round(last().fps)} fps · {Math.round(last().scale * 100)}% scale</p>
              <Show when={report().firstGoalSeconds !== undefined}>
                <p>First barrel · {report().firstGoalSeconds?.toFixed(1)} s</p>
              </Show>
            </div>}
          </Show>
          <fieldset class="mt-3" disabled={state() !== "menu"}>
            <legend>{state() === "playing" ? "Change detail from the menu" : "Detail"}</legend>
            <div class="mt-1 grid grid-cols-3 gap-px">
              <For each={QUALITIES}>
                {(name) => (
                  <label class="cursor-pointer bg-cream/10 py-2.5 text-center capitalize has-checked:bg-cream has-checked:text-deep has-focus-visible:outline-3 has-focus-visible:outline-marigold">
                    <input type="radio" name="quality" class="sr-only" checked={quality() === name} onChange={() => { setQuality(name); save("quality", name); void open(spot(), name); }} />
                    {name}
                  </label>
                )}
              </For>
            </div>
          </fieldset>
          <button type="button" class="mt-3 min-h-11 w-full bg-cream/15 font-medium hover:bg-cream/25" onClick={copy}>{copied() || "Copy report"}</button>
        </section>
      </Show>

      <Show when={state() === "playing"}>
        <Show when={paddling()} fallback={
          <>
            <ScoreHud score={score()} />
            <Show when={!returning()}>
              <button type="button" class={`${button} paddle-back`} title="Leave this wave (P)" onClick={paddle}>Paddle back</button>
            </Show>
          </>
        }>
          <div class={["ocean-hud pointer-events-none", camera() === "first" && "max-sm:portrait:top-[calc(max(1rem,env(safe-area-inset-top))+5.75rem)] max-sm:portrait:bottom-auto!"]}>
            <div class="flex items-baseline gap-2">
              <strong class="display text-3xl text-marigold">{ocean()!.height.toFixed(1)} m</strong>
              <span class="text-xs font-semibold tabular-nums">{Math.ceil(ocean()!.distance)} m away</span>
            </div>
            <div class="my-1.5 h-1 bg-cream/25"><div class={["h-full origin-left transition-transform", ocean()?.ready ? "bg-marigold" : "bg-cream"]} style={{ transform: `scaleX(${Math.max(0, 1 - ocean()!.distance / SPACING)})` }} /></div>
            <p class="text-sm font-semibold">{ocean()?.turning ? "Keep holding…" : ocean()?.ready ? (touch ? "Hold Catch now" : "Hold Space now") : (touch ? "Drag to paddle" : "Paddle with WASD")}</p>
          </div>
          <p class="ocean-count pointer-events-none text-sm font-semibold">{ocean()?.caught} {ocean()?.caught === 1 ? "wave" : "waves"} caught</p>
        </Show>
        <Show when={!paddling()}>
          <div class="ride-feedback pointer-events-none absolute left-[max(1rem,env(safe-area-inset-left))] right-[max(1rem,env(safe-area-inset-right))] top-[calc(max(1rem,env(safe-area-inset-top))+3.75rem)] text-center">
            <Show when={cue()}>{(c) => <div class="mb-5" aria-live="polite"><LessonCard cue={c()} touch={touch} skip={skip} /></div>}</Show>
            <Show when={(stats()?.barrel || last()) && scored()}>
              <p class={["display text-5xl tabular-nums drop-shadow-lg sm:text-6xl", { "text-marigold": !!stats()?.covered }]}>{(stats()?.barrel || last()).toFixed(1)}</p>
              <p class="mt-1 text-sm font-medium drop-shadow">seconds in the barrel{best() ? `, best ${best().toFixed(1)}` : ""}</p>
            </Show>
            <Show keyed when={!cue() || move()?.type === "fall" ? move() : undefined}>
              {(result) => (
                <div class="move-callout mt-5" aria-live="polite">
                  <p class="display text-balance text-3xl drop-shadow-lg sm:text-5xl">{result.name}</p>
                  <p class="mt-1 text-sm font-medium drop-shadow">{describe(result)}</p>
                </div>
              )}
            </Show>
          </div>
        </Show>
      </Show>

      <Show when={state() === "menu" && !fitting() && !replay.active() && !help()}>
        <div class="surf-menu shade absolute inset-x-0 bottom-0 px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-24 sm:px-12 sm:pb-10">
          <div class="flex items-center gap-2 text-sm font-semibold">
            <svg width="24" height="16" viewBox="0 0 24 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" class="text-marigold">
              <path d="M1 13C8 13 8 2 16 2c3 0 5 2 6 4-7-2-8 7 1 7M5 14c4 0 6-5 7-6" />
            </svg>
            <span>{beach().description}</span>
            <Show when={record() > 0}><span class="border-l border-cream/40 pl-2 text-xs">Best {record().toLocaleString("en")}</span></Show>
          </div>
          <h1 class="display mt-2 text-[clamp(2rem,11.8vw,6rem)]">{beach().name}</h1>
          <div role="group" aria-label="Choose a break" class="mt-4 grid max-w-2xl grid-cols-3 gap-px">
            <For each={BREAKS}>{id =>
              <button type="button" aria-pressed={spot() === id ? "true" : "false"} onClick={() => changeBreak(id)}
                class={["min-h-11 border-t-3 px-2.5 py-2.5 text-left backdrop-blur-sm transition-colors sm:px-4", spot() === id ? "border-marigold bg-deep/80" : "border-transparent bg-cream/15 hover:bg-cream/25"]}>
                <span class="block whitespace-nowrap text-[0.8125rem] font-bold sm:text-base">{BREAK_INFO[id].name}</span>
                <span class="mt-0.5 block whitespace-nowrap text-xs tabular-nums sm:text-sm">{BREAK_INFO[id].height} m <span class="ml-1 text-marigold">★ {completed(career, challenges[id])}/3</span></span>
              </button>}
            </For>
          </div>
          <div class="mt-3 flex gap-2">
            <button type="button" class={button} onClick={() => setLogbook(true)}>
              Surf log · <span class="text-marigold">★ {stars()}</span>
              <span class="ml-2 border-l border-cream/25 pl-2">Level {level()}</span>
            </button>
            <replay.Button class={button} />
          </div>
          <div class="surf-choices mt-5 flex flex-wrap items-end gap-3 sm:gap-4">
            <button type="button" class="min-h-11 bg-cream/15 px-5 py-4 font-medium backdrop-blur-sm hover:bg-cream/25" onClick={() => setFitting(true)}>
              {busy() ? "Loading…" : CAST[rider()].name + " · Gear"}
            </button>
            <button type="button" class="display bg-coral px-6 py-4 text-2xl text-deep hover:bg-marigold" disabled={busy()} onClick={() => play(false, true)}>Paddle out</button>
            <button type="button" class="min-h-11 bg-cream/15 px-6 py-4 font-medium backdrop-blur-sm hover:bg-cream/25" disabled={busy()} onClick={() => play(saved("taught", ["yes", "no"], "no") === "no")}>Quick ride</button>
            <button type="button" class="min-h-11 bg-cream/15 px-6 py-4 font-medium backdrop-blur-sm hover:bg-cream/25" onClick={() => setHelp(true)}>How to play</button>
          </div>
        </div>
      </Show>

      <Show when={fitting()}>
        <GearRoom rider={rider()} gear={gear()} level={level()} change={choose} busy={busy()} problem={gearError()}
          turn={turn => session?.send({ type: "fitting", turn })} close={() => setFitting(false)} />
      </Show>
      <Show when={notice() && !replay.active()}>
        <p class="award pointer-events-none absolute bg-deep/90 px-4 py-2 text-center text-sm font-bold text-marigold" role="status">{notice()}</p>
      </Show>
      <Show when={logbook()}>
        <Logbook reward={reward()} career={career} session={log?.session} spot={spot()} close={() => setLogbook(false)} />
      </Show>
      <Show when={state() === "menu" && help() && !replay.active()}>
        <HowToPlay touch={touch} close={() => setHelp(false)} practise={() => play(true)} />
      </Show>

      <replay.Player />
      <Show when={state() === "loading"}>
        <p class="absolute inset-0 grid place-items-center bg-deep font-medium" role="status">Loading {beach().name}…</p>
      </Show>
      <Show when={state() === "failed"}>
        <div class="absolute inset-0 grid place-items-center bg-deep p-8">
          <div class="max-w-md">
            <h1 class="display text-5xl">No surf today</h1>
            <p class="mt-4 leading-relaxed">{problem()}</p>
            <button type="button" class="display mt-6 bg-coral px-7 py-4 text-xl text-deep hover:bg-marigold" onClick={() => location.reload()}>Reload</button>
          </div>
        </div>
      </Show>
    </main>
  );
};
