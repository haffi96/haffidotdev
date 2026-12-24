import type { ParentProps } from "solid-js";
import type { Language } from "../languages";
import { scenes } from "./landscape";

const paths = {
  basic: '<path d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4"/>',
  captions:
    '<rect x="1" y="4" width="22" height="16" rx="4"/><path d="M10 10a2.5 2.5 0 1 0 0 4m9-4a2.5 2.5 0 1 0 0 4"/>',
  chevron: '<path d="m6 10 6 6 6-6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  cloud: '<path d="M6 19a5 5 0 1 1 .7-10A6.5 6.5 0 0 1 19 10a4.5 4.5 0 0 1-1 9Z"/>',
  device: '<rect x="5" y="2" width="14" height="20" rx="3"/><path d="M11 18h2"/>',
  hangup: '<path d="M2 14q10-11 20 0l-3 4-4-2v-3a12 12 0 0 0-6 0v3l-4 2Z"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/>',
  moon: '<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="4"/>',
  play: '<path d="M6 4l13 8-13 8Z" fill="currentColor"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  replay: '<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6"/><path d="m10 9 5 3-5 3Z"/>',
  sample: '<path d="M7 5v14l11-7Z" fill="currentColor"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  send: '<path d="M12 20V4M5 11l7-7 7 7"/>',
  settings:
    '<path d="M3 7h3m4 0h11M3 17h11m4 0h3"/><circle cx="8" cy="7" r="2.5"/><circle cx="16" cy="17" r="2.5"/>',
  sidebar: '<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M9 4v16"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>',
  storage: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M7 6.5h1"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  tick: '<path d="m4 12 5 5L20 6"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
  voice: '<path stroke-width="2.4" d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4"/>',
};
export type IconName = keyof typeof paths;

export function Icon(props: { name: IconName }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      innerHTML={paths[props.name]}
    />
  );
}

const print = {
  fill: "none",
  stroke: "currentColor",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
} as const;

// Hidden source for the woodcuts below.
export function Scenes() {
  return <svg id="scenes" width="0" height="0" stroke-width="1.2" {...print} innerHTML={scenes} />;
}

export function Landscape(props: { language: Language }) {
  const desert = () => props.language === "chakobsa";
  const open = () => desert() || props.language === "dothraki" || props.language === "klingon";
  return (
    <svg class="landscape" viewBox="0 0 400 164" stroke-width="1" {...print}>
      <use href="#land" class={{ hidden: desert() }} />
      <use href="#birds" class={{ hidden: desert() || props.language === "klingon" }} />
      <use href={"#scene-" + props.language} />
      <use href="#pines" class={{ hidden: open() }} />
    </svg>
  );
}

export function SceneCard(props: { language: Language }) {
  return (
    <svg viewBox="100 4 200 128" stroke-width="1.2" {...print}>
      <circle class="card-sun" cx="206" cy="66" r="50" fill="var(--sun)" stroke="none" />
      <use href={"#scene-" + props.language} />
    </svg>
  );
}

// A native dialog that also closes from its backdrop. The caller opens it.
export function Dialog(
  props: ParentProps<{
    id: string;
    class?: string;
    title: string;
    hint?: string;
    inert?: boolean;
    ref: (dialog: HTMLDialogElement) => void;
    onDismiss: () => void;
    onClose?: () => void;
  }>,
) {
  return (
    <dialog
      id={props.id}
      class={props.class}
      aria-labelledby={props.title}
      aria-describedby={props.hint}
      inert={props.inert}
      ref={(dialog) => props.ref(dialog)}
      onClose={() => props.onClose?.()}
      onCancel={(event) => {
        event.preventDefault();
        props.onDismiss();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < box.left ||
          event.clientX > box.right ||
          event.clientY < box.top ||
          event.clientY > box.bottom
        )
          props.onDismiss();
      }}
    >
      {props.children}
    </dialog>
  );
}

export function stored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    // Storage may be disabled in a private browsing window.
    return null;
  }
}

export function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Keep the choice for the current page.
  }
}
