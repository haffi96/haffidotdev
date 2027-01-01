import { For, Show, onSettled } from "solid-js";
import { LEVELS, levelFor, type Career, type Goal } from "@haffi/engine/progress";
import { challenges, achievements, completed } from "../surf/career.ts";
import { BREAK_INFO, BREAKS, type BreakName } from "../surf/location.ts";

export const Rank = (props: { career: Career }) => {
  const count = () => props.career.stars.length;
  const level = () => levelFor(count());
  return <div class="flex items-center gap-3 text-sm font-bold tabular-nums">
    <span class="text-marigold">★ {count()}</span>
    <span>Level {level()}</span>
    <Show when={LEVELS[level()]}>{target => <span class="text-cream/75">{target() - count()} to next level</span>}</Show>
  </div>;
};

export const Logbook = (props: { career: Career; session?: Career; spot?: BreakName; close: () => void; reward?: string }) => {
  let dialog!: HTMLDialogElement;
  onSettled(() => {
    dialog.showModal();
    return () => dialog.close();
  });
  const order = props.spot ? [props.spot, ...BREAKS.filter(b => b !== props.spot)] : BREAKS;
  const list = (name: string, items: Goal[], spot?: BreakName) => (
    <section class="mt-7">
      <h3 class="display flex items-center justify-between text-3xl">
        {name}<span class="text-xl text-marigold">{completed(props.career, items)} / {items.length}</span>
      </h3>
      <Show when={spot}>
        <p class="mt-2 text-sm opacity-75">Best ride {(props.career.records["surf." + spot + ".score"] ?? 0).toLocaleString("en")} pts</p>
      </Show>
      <ul class="mt-3 divide-y divide-cream/15 border-y border-cream/15">
        <For each={items}>{g => {
          const done = props.career.stars.includes(g.id);
          const value = props.career.records[g.metric] ?? 0;
          return <li class="flex items-center gap-3 py-3">
            <span class={done ? "text-marigold" : "opacity-50"} aria-label={done ? "Complete" : "Open"}>{done ? "★" : "☆"}</span>
            <div class="flex-1"><strong>{g.title}</strong><p class="text-sm text-cream/80">{g.objective}</p></div>
            <Show when={!done && g.target > 1}><span class="text-xs tabular-nums">{Math.floor(value * 10) / 10} / {g.target}</span></Show>
          </li>;
        }}</For>
      </ul>
    </section>
  );
  const stats = (label: string, data: Career) => (
    <section class="mt-6 bg-cream/10 p-4">
      <h3 class="text-sm font-semibold text-marigold">{label}</h3>
      <dl class="mt-3 grid grid-cols-3 gap-3">
        <For each={[["points","Banked"],["score","Best ride"],["combo","Top combo"],["catches","Catches"],["barrel","Best barrel"],["airs","Landed airs"]] as const}>
          {([metric, name]) => {
            const n = data.records["surf." + metric] ?? 0;
            return <div><dt class="text-xs opacity-80">{name}</dt><dd class="display mt-1 text-2xl">
              {metric === "barrel" ? n.toFixed(1) + "s" : (metric === "combo" ? "×" : "") + n.toLocaleString("en")}
            </dd></div>;
          }}
        </For>
      </dl>
    </section>
  );
  return <dialog ref={dialog} aria-labelledby="log-title" onCancel={props.close} class="logbook">
    <div class="sticky top-0 z-10 flex items-center justify-between bg-deep py-4">
      <h2 id="log-title" class="display text-4xl">Surf log</h2>
      <button type="button" class="min-h-11 bg-cream/15 px-4 font-medium hover:bg-cream/25" onClick={props.close}>Done</button>
    </div>
    <Rank career={props.career} />
    <p class="mt-2 text-sm">Earn one star for each challenge or achievement. {props.reward}</p>
    <Show when={props.session}>{s => stats("Last session", s())}</Show>
    {stats("All time on this device", props.career)}
    <For each={order}>{b => list(BREAK_INFO[b].name, challenges[b], b)}</For>
    {list("Achievements", achievements)}
  </dialog>;
};
