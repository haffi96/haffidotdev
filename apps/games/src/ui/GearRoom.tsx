import { CAST, RIDER_IDS, type RiderId } from "@haffi/engine/rider/cast";
import { availableGear, BOARDS, DEFAULT_GEAR, GEAR_UNLOCKS, OUTFITS, palette, type Gear } from "@haffi/engine/rider/gear";
import { createSignal, For, Show, onSettled } from "solid-js";
import "./gear.css";

const key = "games.surf.gear.v1";
export function readGear(level: number): Gear {
  try { return availableGear(JSON.parse(localStorage.getItem(key) ?? "null"), level); }
  catch { return DEFAULT_GEAR; }
}

export function saveGear(id: RiderId, gear: Gear) {
  try {
    localStorage.setItem("rider", id);
    localStorage.setItem(key, JSON.stringify(gear));
  } catch { /* Private windows still keep the selection for the session. */ }
}

const styles: Record<RiderId, string> = {
  woman: "Loose stance, wide arms",
  man: "Low stance, powerful turns",
  kai: "Tall stance, compact turns",
  ines: "Deep lean, sweeping turns",
};

// The browser expects sRGB, while the renderer shades in linear light.
const swatch = (c: number[]) => "rgb(" + c.map(v => Math.round(255 * (v < 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))).join(" ") + ")";

const Board = (props: { rider: RiderId; gear: Gear }) => {
  const colour = () => palette(CAST[props.rider], props.gear);
  return <svg class="h-6 w-20 max-w-full" viewBox="0 0 96 26" aria-hidden="true">
    <path d="M3 6Q62 -7 94 13Q62 33 3 20Z" fill={swatch(colour().board)} stroke="currentColor" stroke-width="1.5" />
    <Show when={props.gear.board === "classic"}>
      <path d="M64 3L60 13L64 23M74 5L71 13L74 21" stroke={swatch(colour().main)} stroke-width="5" fill="none" />
      <path d="M80 8L78 13L80 18" stroke="#f5a81c" stroke-width="3" fill="none" />
    </Show>
    <Show when={props.gear.board === "reef"}>
      <path d="M32 3q7 5 0 10t0 10m13-20q7 5 0 10t0 10m13-20q7 5 0 10t0 10m13-17q7 4 0 7t0 7" stroke="#0e366f" stroke-width="5" fill="none" />
    </Show>
    <Show when={props.gear.board === "solstice"}>
      <path d="M9 7H60M9 19H60" stroke="#f5a81c" stroke-width="2" />
      <circle cx="69" cy="13" r="7.5" fill="#f0522d" stroke="#f5a81c" stroke-width="2" />
    </Show>
    <path d="M12 7H24V19H12Z" fill="#23282c" />
  </svg>;
};

const Outfit = (props: { rider: RiderId; outfit: Gear["outfit"] }) => {
  const colour = () => palette(CAST[props.rider], { ...DEFAULT_GEAR, outfit: props.outfit });
  return <svg class="size-7" viewBox="0 0 32 28" aria-hidden="true">
    <path d="M10 2L2 5L1 13L8 15V26H24V15L31 13L30 5L22 2Q16 8 10 2Z" fill={swatch(colour().second)} stroke="currentColor" />
    <path d="M10 3Q16 10 22 3V25H10Z" fill={swatch(colour().main)} />
    <path d={props.outfit === "horizon" ? "M6 10L22 21" : props.outfit === "nightfall" ? "M4 9L16 17L28 9" : "M7 9H25"}
      fill="none" stroke={swatch(colour().trim)} stroke-width="2.5" />
  </svg>;
};

type Props = {
  rider: RiderId;
  gear: Gear;
  level: number;
  busy?: boolean;
  problem?: string;
  change: (id: RiderId, gear: Gear) => void;
  turn: (angle?: number) => void;
  close: () => void;
};

export const GearRoom = (props: Props) => {
  let dialog!: HTMLDialogElement;
  const categories = ["Rider", "Board", "Outfit"] as const;
  const [category, setCategory] = createSignal<typeof categories[number]>("Rider");
  const hint = () => {
    if (props.problem) return props.problem;
    if (props.busy) return "Loading rider…";
    if (category() === "Rider") return styles[props.rider];
    return GEAR_UNLOCKS.some(item => item.level > props.level && item.kind === category().toLowerCase())
      ? "Earn stars in your surf log to unlock gear." : "Tap the preview to see the other side.";
  };
  let angle = 0;
  let start = 0;
  let initial = 0;
  let dragged = false;
  onSettled(() => {
    props.turn(angle);
    dialog.showModal();
    return () => {
      props.turn(undefined);
      dialog.close();
    };
  });
  return <dialog ref={dialog} class="gear-room" aria-labelledby="gear-title" onCancel={props.close}>
    <button type="button" class="gear-turn" aria-label="Turn rider and board"
      onPointerDown={e => {
        if (!e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start = e.clientX;
        initial = angle;
        dragged = false;
      }}
      onPointerMove={e => {
        if (!e.isPrimary || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const dx = e.clientX - start;
        if (!dragged && Math.abs(dx) < 5) return;
        dragged = true;
        angle = initial + dx * 2 * Math.PI / e.currentTarget.clientWidth;
        props.turn(angle);
      }}
      onClick={e => {
        if (dragged && e.detail !== 0) return;
        angle += Math.PI;
        props.turn(angle);
      }}>
      <span>↔ Drag to turn</span>
    </button>
    <section class="gear-panel">
      <header class="sticky top-0 z-10 flex items-center justify-between gap-3 bg-deep py-3">
        <h2 id="gear-title" class="display text-3xl">Rider &amp; gear</h2>
        <span class="ml-auto text-sm font-bold text-marigold">Lv. {props.level}</span>
        <button type="button" class="min-h-11 bg-coral px-4 font-bold text-deep hover:bg-marigold" onClick={props.close}>Done</button>
      </header>
      <div class="gear-categories" role="group" aria-label="Choose what to change">
        <For each={categories}>{name => (
          <button type="button" aria-pressed={category() === name ? "true" : "false"} onClick={() => setCategory(name)}>{name}</button>
        )}</For>
      </div>
      <fieldset hidden={category() !== "Rider"}>
        <legend class="sr-only">Rider</legend>
        <div class="grid grid-cols-4 gap-px">
          <For each={RIDER_IDS}>{id => (
            <button type="button" aria-pressed={props.rider === id ? "true" : "false"} onClick={() => props.change(id, props.gear)}>
              <span class="h-1.5 w-7" style={{ background: swatch(CAST[id].colors.main) }} />{CAST[id].name}
            </button>
          )}</For>
        </div>
      </fieldset>
      <fieldset hidden={category() !== "Board"}>
        <legend class="sr-only">Board</legend>
        <div class="grid grid-cols-3 gap-px">
          <For each={BOARDS}>{item => (
            <button type="button" aria-pressed={props.gear.board === item.id ? "true" : "false"} disabled={props.level < item.level}
              onClick={() => props.change(props.rider, { ...props.gear, board: item.id })}>
              <Board rider={props.rider} gear={{ ...props.gear, board: item.id }} />
              {item.name}
              <Show when={props.level < item.level}><small>Level {item.level}</small></Show>
            </button>
          )}</For>
        </div>
      </fieldset>
      <fieldset hidden={category() !== "Outfit"}>
        <legend class="sr-only">Outfit</legend>
        <div class="grid grid-cols-3 gap-px">
          <For each={OUTFITS}>{item => (
            <button type="button" aria-pressed={props.gear.outfit === item.id ? "true" : "false"} disabled={props.level < item.level}
              onClick={() => props.change(props.rider, { ...props.gear, outfit: item.id })}>
              <Outfit rider={props.rider} outfit={item.id} />
              {item.name}
              <Show when={props.level < item.level}><small>Level {item.level}</small></Show>
            </button>
          )}</For>
        </div>
      </fieldset>
      <p role="status" class="mt-2 text-sm text-cream/85">{hint()}</p>
    </section>
  </dialog>;
};
