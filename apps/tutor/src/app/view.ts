import { createSignal } from "solid-js";

// Elements that audio and lesson code scroll, measure or focus. Set by refs in App.
export const view = {} as {
  thread: HTMLElement;
  composer: HTMLElement;
  text: HTMLTextAreaElement;
  mic: HTMLButtonElement;
  call: HTMLButtonElement;
};

export type Status = { text: string; retry?: () => void };
const [status, show] = createSignal<Status>({ text: "" });
export { status };
export const setStatus = (text: string, retry?: () => void) => show({ text, retry });

export type Menu = "languages" | "playback";
const [menu, setMenu] = createSignal<Menu>();
const [enginesOpen, setEnginesOpen] = createSignal(false);
export { enginesOpen, menu, setEnginesOpen };

export function openMenu(next?: Menu) {
  setEnginesOpen(false);
  setMenu(next);
}
