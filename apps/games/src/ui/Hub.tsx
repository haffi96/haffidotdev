import { readCareer } from "../career.ts";
import { haffiDomain } from "@haffi/shared";
import { createSignal, For, Show } from "solid-js";
import { BREAK_INFO, BREAKS } from "../surf/location.ts";
import { challenges, completed } from "../surf/career.ts";
import { Logbook, Rank } from "./Logbook.tsx";
import { Install } from "./Install.tsx";

const Arrow = () => <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" stroke-width="2" fill="none">
  <path d="M3 17 17 3M4 3h13v13" />
</svg>;

export const Hub = () => {
  const career = readCareer();
  const [log, setLog] = createSignal(false);
  return (
    <main class="hub">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <img src="/games-192.png" width="48" height="48" alt="" />
          <h1 class="display text-3xl">Games</h1>
        </div>
        <div class="flex items-center gap-4">
          <button class="min-h-11 text-sm font-bold hover:text-marigold" onClick={() => setLog(true)}>Surf log</button>
          <Install />
        </div>
      </header>
      <div class="mt-4 grid gap-3 md:grid-cols-2">
        <For each={[
          { title: "Surf", path: "surf", text: "Three breaks · Nine challenges" },
          { title: "Kayak", path: "kayak", text: "Cascade Gorge · 480 m time trial" },
        ]}>{game =>
          <a href={"/" + game.path} aria-label={"Play " + game.title}
            class="hub-cover group relative isolate flex flex-col justify-end overflow-hidden">
            <img src={"/" + game.path + ".jpg"} alt="" class="absolute inset-0 -z-20 size-full object-cover" />
            <div class="shade absolute inset-0 -z-10" />
            <div class="flex items-end justify-between gap-2">
              <h2 class="display text-[clamp(4rem,9vw,8rem)]">{game.title}</h2>
              <span class="mb-1 bg-coral p-4 text-deep group-hover:bg-marigold"><Arrow /></span>
            </div>
            <p class="mt-3 font-medium">{game.text}</p>
          </a>
        }</For>
      </div>
      <section aria-label="Surf breaks" class="py-6">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 class="display text-3xl">Choose a break</h2>
          <Rank career={career} />
        </div>
        <div class="grid gap-px bg-cream/20 sm:grid-cols-3">
          <For each={BREAKS}>{(id, i) =>
            <a href={"/surf?break=" + id} class="flex items-center gap-4 bg-[#102c40] p-4 hover:bg-[#194259] sm:flex-wrap">
              <svg width="56" height="48" viewBox="0 0 56 48" fill="none" aria-hidden="true">
                <circle cx={38 - i() * 9} cy={19 - i() * 4} r="9" fill={["#f0522d", "#f5a81c", "#f6ecd6"][i()]} />
                <path d={["M2 36Q14 36 23 25T42 23Q30 33 54 36","M2 36C17 36 16 7 42 18Q23 20 54 36","M2 36C16 36 10 -4 45 13C25 17 34 36 54 36"][i()]} fill="#37b8b6" />
                <path d="M8 41H44m4 0h5" stroke="#f6ecd6" stroke-width="2" />
              </svg>
              <div class="flex-1 whitespace-nowrap">
                <h3 class="display text-2xl">{BREAK_INFO[id].name}</h3>
                <p class="mt-1.5 text-sm">{BREAK_INFO[id].height} m · <span class="text-marigold">★ {completed(career, challenges[id])}/3</span></p>
              </div>
              <Arrow />
            </a>}
          </For>
        </div>
      </section>
      <footer class="flex flex-wrap justify-between gap-2 border-t border-cream/20 pt-4 text-sm text-cream/75">
        <p>On deck · Paddle board, Snowboard</p>
        <span>games.{haffiDomain}</span>
      </footer>
      <Show when={log()}><Logbook career={career} close={() => setLog(false)} /></Show>
    </main>
  );
};
