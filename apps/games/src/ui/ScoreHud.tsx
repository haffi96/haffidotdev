import { createEffect, createSignal, Show } from "solid-js";
import type { ScoreFrame } from "../surf/score.ts";
import "./score.css";

const KEY = "surfBestScore";
const format = new Intl.NumberFormat("en");
let bestThisVisit = 0;

export const readBestScore = () => {
  try {
    const saved = Number(localStorage.getItem(KEY));
    if (Number.isSafeInteger(saved)) bestThisVisit = Math.max(bestThisVisit, saved);
  } catch { /* The record still lasts for this visit. */ }
  return bestThisVisit;
};

export const ScoreHud = (props: { score: ScoreFrame }) => {
  const [best, setBest] = createSignal(readBestScore());
  createEffect(() => props.score.total, (total) => {
    if (total <= bestThisVisit) return;
    bestThisVisit = Math.max(readBestScore(), total);
    setBest(bestThisVisit);
    try { localStorage.setItem(KEY, String(bestThisVisit)); } catch { /* Storage can be disabled. */ }
  });

  return (
    <section class="ride-score" aria-label="Ride score">
      <div class="flex items-baseline gap-2">
        <strong class="display text-3xl sm:text-4xl">{format.format(props.score.total)}</strong>
        <span class="text-xs font-semibold">Best {format.format(best())}</span>
      </div>
      <Show when={props.score.pending}>
        <div class="mt-1.5 flex items-center gap-1.5">
          <Show keyed when={props.score.multiplier}>
            {(factor) => <strong class="ride-multiplier display">×{factor}</strong>}
          </Show>
          <span class="display text-xl">+{format.format(props.score.pending)}</span>
          <span class="text-xs">{props.score.count} {props.score.count === 1 ? "move" : "moves"}</span>
        </div>
        <Show when={props.score.link}><p class="text-xs font-bold text-marigold">{props.score.link} +100</p></Show>
        <div class="ride-clock" aria-hidden="true">
          <div style={{ transform: `scaleX(${props.score.remaining})` }} />
        </div>
      </Show>
      <div class="ride-settlement" role="status">
        <Show keyed when={props.score.change}>
          {(change) => (
            <span class={change > 0 ? "bg-marigold text-deep" : "bg-deep text-cream"}>
              {props.score.full ? "×5 · " : ""}{format.format(Math.abs(change))} {change > 0 ? "banked" : "lost"}
            </span>
          )}
        </Show>
      </div>
    </section>
  );
};
