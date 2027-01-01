import { haffiDomain } from "@haffi/shared";
import { For } from "solid-js";
import { Install } from "./Install.tsx";

const Arrow = () => <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" stroke-width="2" fill="none">
  <path d="M3 17 17 3M4 3h13v13" />
</svg>;

export const Hub = () => (
  <main class="hub">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <img src="/games-192.png" width="48" height="48" alt="" />
        <h1 class="display text-3xl">Games</h1>
      </div>
      <Install />
    </header>
    <div class="my-4 grid flex-1 gap-3 md:grid-cols-3">
      <For each={[
        { title: "Surf", path: "surf", text: "Three breaks · Nine challenges" },
        { title: "Kayak", path: "kayak", text: "Cascade Gorge · 480 m time trial" },
        { title: "Snowboard", path: "snow", text: "Ravenhorn · 900 m, seven jumps" },
      ]}>{game =>
        <a href={"/" + game.path} aria-label={"Play " + game.title}
          class="hub-cover group relative isolate flex flex-col justify-end overflow-hidden">
          <img src={"/" + game.path + ".jpg"} alt="" class="absolute inset-0 -z-20 size-full object-cover" />
          <div class="shade absolute inset-0 -z-10" />
          <div class="flex items-end justify-between gap-2">
            <h2 class="display text-[clamp(3.4rem,5vw,6.5rem)]">{game.title}</h2>
            <span class="mb-1 bg-coral p-4 text-deep group-hover:bg-marigold"><Arrow /></span>
          </div>
          <p class="mt-3 font-medium">{game.text}</p>
        </a>
      }</For>
    </div>
    <footer class="flex flex-wrap justify-between gap-2 border-t border-cream/20 pt-4 text-sm text-cream/75">
      <p>On deck · Paddle board</p>
      <span>games.{haffiDomain}</span>
    </footer>
  </main>
);
