import { haffiDomain } from "@haffi/shared";
import { For } from "solid-js";

const next = ["Kayak", "Paddle board", "Snowboard"];

export const Hub = () => (
  <main class="relative flex min-h-full flex-col justify-end overflow-hidden">
    <img src="/surf.jpg" alt="A surfer in a coral and navy suit riding inside a turquoise barrel" class="absolute inset-0 h-full w-full object-cover object-[38%_50%]" />
    <div class="shade absolute inset-x-0 bottom-0 h-3/4" />
    <p class="absolute left-6 top-6 text-sm font-medium sm:left-12 sm:top-10">games.{haffiDomain}</p>
    <div class="relative grid gap-10 px-6 pb-10 sm:px-12 sm:pb-12 lg:grid-cols-[1fr_auto] lg:items-end">
      <div>
        <h1 class="display text-[clamp(4.5rem,17vw,13rem)]">Surf</h1>
        <p class="mt-4 max-w-md text-lg leading-snug">Paddle out at three breaks, pick a wave and ride it. Chase a barrel or link tricks off the lip.</p>
        <a href="/surf" class="display mt-7 inline-block bg-coral px-9 py-5 text-2xl text-deep transition-colors hover:bg-marigold">Paddle out</a>
      </div>
      <div class="text-sm">
        <p class="opacity-75">Same riders, coming next</p>
        <ul class="mt-1 flex gap-4 font-medium lg:block">
          <For each={next}>{(name) => <li>{name}</li>}</For>
        </ul>
      </div>
    </div>
  </main>
);
