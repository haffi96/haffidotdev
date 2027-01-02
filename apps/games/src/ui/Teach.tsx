/** Teaching on screen: the lesson card during a ride, and the list of controls on the start screen. */
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";
import { BARREL_SECONDS, LESSONS, type Cue } from "../surf/coach.ts";

const Key = (props: { children: string }) => (
  <kbd class={["mx-0.5 inline-grid h-9 min-w-9 place-items-center rounded-md bg-cream px-2 align-middle font-sans font-bold leading-none text-deep", `${props.children}`.length === 1 ? "text-2xl" : "text-base"]}>{props.children}</kbd>
);

/** What to do, and why, for the lesson at hand. */
const words = (cue: Cue, touch: boolean): { act: JSX.Element; why: string } => {
  if (cue.lesson === "over") return { act: "That is everything. The wave is yours.", why: "Link different moves to raise your multiplier." };
  if (cue.at === "wipeout") return { act: "Let go for the next wave", why: "You’ll pick up at this lesson." };
  if (cue.at === "done") {
    if (cue.lesson === "barrel") return { act: "You rode the barrel!", why: "You score when you ride out of the curl." };
    return { act: { climb: "That is climbing.", drop: "Down you go.", jump: "Landed it!", spin: "You landed a trick!" }[cue.lesson], why: "" };
  }
  if (cue.at === "flying") {
    if (cue.lesson === "jump") return { act: "Let go of everything", why: "The rider lines up the landing alone." };
    return { act: touch ? "Drag left or right to spin" : <>Hold <Key>←</Key> or <Key>→</Key> to spin</>, why: "Let go before you come down, so the board can straighten out." };
  }
  switch (cue.lesson) {
    case "climb": return { act: touch ? "Drag left and hold" : <>Hold <Key>←</Key></>, why: "The wave is on your left, so left climbs it." };
    case "drop": return { act: touch ? "Drag right and hold" : <>Hold <Key>→</Key></>, why: "Right drops down the wave and picks up speed." };
    case "barrel": {
      const down = touch ? "Drag down and hold" : <>Hold <Key>↓</Key></>;
      switch (cue.at) {
        case "try": return { act: down, why: "Slow down so the wave curls over you and forms a barrel." };
        case "wrongWay": return { act: touch ? "Drag straight down and hold" : <>Hold only <Key>↓</Key></>, why: touch ? "Lift your fingers first, then use one finger to slow down." : "Release the other keys to slow into the barrel." };
        case "slowing": return { act: touch ? "Keep holding down" : <>Keep holding <Key>↓</Key></>, why: "The wave is catching up. Let go when it curls over you." };
        case "inside": return { act: "You’re in! Let go", why: `Stay inside for ${BARREL_SECONDS} seconds. The board will hold its line.` };
        case "retry": return { act: down, why: "You slipped out. Slow down to get back under the curl." };
      }
    }
    case "jump": return { act: touch ? "Drag left and hold Jump" : <>Hold <Key>←</Key> and <Key>Space</Key></>, why: "Keep holding until you fly off the top." };
    case "spin": return { act: touch ? "Jump again: drag left and hold Jump" : <>Jump again: <Key>←</Key> and <Key>Space</Key></>, why: "This time you will spin in the air." };
  }
};

export const LessonCard = (props: { cue: Cue; touch: boolean; skip: () => void }) => {
  const text = () => words(props.cue, props.touch);
  const index = () => (props.cue.lesson === "over" ? LESSONS.length : LESSONS.indexOf(props.cue.lesson) + ("at" in props.cue && props.cue.at === "done" ? 1 : 0));
  return (
    <div class="mx-auto w-full max-w-md bg-deep/80 px-5 py-4 text-left backdrop-blur-sm">
      <div class="flex gap-1.5" role="img" aria-label={`${index()} of ${LESSONS.length} lessons done`}>
        <For each={LESSONS}>{(_, i) => <span class={["h-1 flex-1", i() < index() ? "bg-marigold" : "bg-cream/25"]} />}</For>
      </div>
      <p class="mt-3 text-xl font-semibold leading-snug">{text().act}</p>
      <div class="flex items-end justify-between gap-4">
        <p class="min-h-10 flex-1 text-sm leading-snug opacity-85">{text().why}</p>
        <Show when={props.cue.lesson !== "over"}>
          <button type="button" class="pointer-events-auto -mb-2 -mr-2 min-h-11 px-2 text-sm font-medium underline underline-offset-4 hover:text-marigold" onClick={props.skip}>Skip lessons</button>
        </Show>
      </div>
    </div>
  );
};

const CONTROLS: { what: string; keys: string[]; join?: string; keyboard?: string; touch: string }[] = [
  { what: "Climb the wave", keys: ["←"], touch: "Drag left" },
  { what: "Drop onto the flats", keys: ["→"], touch: "Hold a right drag" },
  { what: "Slow into the barrel", keys: ["↓"], touch: "Drag down" },
  { what: "Speed out ahead", keys: ["↑"], touch: "Drag up" },
  { what: "Jump off the top", keys: ["←", "Space"], join: "and", touch: "Drag left and hold Jump" },
  { what: "Spin in the air", keys: ["←", "→"], join: "or", touch: "Drag left or right" },
  { what: "Flip in the air", keys: ["↑", "↓"], join: "or", touch: "Drag up or down" },
  { what: "Grab the board in the air", keys: ["Space"], touch: "Hold Jump" },
  { what: "Nose reach in a spin", keys: ["Space", "←"], join: "and", touch: "Hold Jump and drag left" },
  { what: "Tail tweak in a spin", keys: ["Space", "→"], join: "and", touch: "Hold Jump and drag right" },
  { what: "Kickflip", keys: [], keyboard: "Release, then tap Space on the way up", touch: "Release, then tap Jump on the way up" },
  { what: "Heelflip", keys: [], keyboard: "Hold ↑ and tap Space", touch: "Drag up and tap Jump" },
  { what: "Double kickflip", keys: [], keyboard: "Hold ↓ and tap Space", touch: "Drag down and tap Jump" },
  { what: "360 Shove-it", keys: [], keyboard: "Hold ← and tap Space", touch: "Drag left and tap Jump" },
  { what: "Tre flip", keys: [], keyboard: "Hold → and tap Space", touch: "Drag right and tap Jump" },
  { what: "Land", keys: [], touch: "Let go of everything" },
  { what: "First person and other views", keys: ["C"], touch: "Camera button" },
];

export const HowToPlay = (props: { touch: boolean; close: () => void; practise: () => void }) => (
  <section class="absolute inset-0 overflow-y-auto bg-deep/90 px-6 py-[max(4.5rem,env(safe-area-inset-top))] backdrop-blur-sm sm:px-12" aria-labelledby="how">
    <div class="mx-auto max-w-4xl">
      <h2 id="how" class="display text-5xl sm:text-6xl">How to play</h2>
      <p class="mt-4 max-w-xl leading-relaxed"><strong class="text-marigold">Paddle out.</strong> {props.touch ? "Drag in any direction" : "Use the arrows or WASD"} to paddle. Watch the height and distance of the next wave. Hold {props.touch ? "Catch" : "Space"} when the meter turns gold to turn shoreward and stand up. Release to skip a wave. Paddle back ends your ride and lets you find another wave.</p>
      <p class="mt-3 max-w-xl leading-relaxed"><strong class="text-marigold">Quick ride.</strong> Start on a wave. Ride right onto the flats and cut left to climb back up. Race ahead along the shoulder or slow down to get inside the barrel. Release the controls to hold a line.</p>
      <dl class="mt-6 gap-x-12 sm:grid sm:grid-cols-2">
        <For each={CONTROLS}>
          {({ what, keys, join, keyboard, touch }) => (
            <div class="flex min-h-12 items-center justify-between gap-4 border-t border-cream/20 py-1.5">
              <dt class="font-medium">{what}</dt>
              <dd class="text-right">
                <Show when={!props.touch && keys.length} fallback={props.touch ? touch : keyboard ?? touch}>
                  <For each={keys}>{(key, i) => <><Show when={i() > 0}> {join} </Show><Key>{key}</Key></>}</For>
                </Show>
              </dd>
            </div>
          )}
        </For>
      </dl>
      <div class="mt-6 max-w-2xl space-y-3 leading-relaxed">
        <p><strong class="text-marigold">Board tricks.</strong> Let go after takeoff. While rising, tap {props.touch ? "Jump" : "Space"} again to release the board, or hold it to grab. Use a direction to change the trick.</p>
        <p><strong class="text-marigold">Combos.</strong> Link turns, barrel exits and landed tricks within four seconds. New moves raise the multiplier and reset the timer. Repeats earn half points. The timer pauses in the air. Bank your points by reaching ×5 or riding out the timer. A wipeout costs the unbanked combo. Earn 100 extra base points once per chain by going from a barrel exit or lip rebound into an air, or from an air into a bottom turn.</p>
      </div>
      <div class="mt-8 flex flex-wrap gap-4">
        <button type="button" class="display bg-coral px-8 py-4 text-2xl text-deep hover:bg-marigold" onClick={props.practise}>Teach me on the wave</button>
        <button type="button" class="min-h-11 bg-cream/15 px-6 font-medium hover:bg-cream/25" onClick={props.close}>Back</button>
      </div>
    </div>
  </section>
);
