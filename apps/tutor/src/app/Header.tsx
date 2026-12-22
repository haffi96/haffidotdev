import { createEffect, createSignal, For } from "solid-js";
import { collectionOf, collections, languages, type Language } from "../languages";
import { openSidebar, recover, sidebar } from "./history";
import { newLesson } from "./Lessons";
import { language, lastUsed, locked, recording, select, subject } from "./lesson";
import { Icon, store, stored } from "./ui";
import { menu, openMenu } from "./view";

const systemDark = matchMedia("(prefers-color-scheme: dark)");
const saved = stored("lingua-theme");
const chosen = saved === "dark" || saved === "light";
const [dark, setDark] = createSignal(chosen ? saved === "dark" : systemDark.matches);
// Set the first theme before anything renders.
document.documentElement.dataset.theme = (chosen ? saved === "dark" : systemDark.matches) ? "dark" : "light";
if (!chosen) systemDark.onchange = () => setDark(systemDark.matches);

function Theme() {
  const title = () => (dark() ? "Switch to light mode" : "Switch to dark mode");
  createEffect(dark, (dark) => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  });
  return (
    <button
      id="theme"
      title={title()}
      aria-label={title()}
      onClick={() => {
        systemDark.onchange = null;
        store("lingua-theme", dark() ? "light" : "dark");
        setDark(!dark());
      }}
    >
      <Icon name="moon" />
      <Icon name="sun" />
    </button>
  );
}

function Languages() {
  let toggle!: HTMLButtonElement;
  let nav!: HTMLElement;
  const open = () => menu() === "languages";
  createEffect(open, (open) => {
    if (open) nav.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  });
  return (
    <div id="languages" data-menu="languages" inert={recording()}>
      <div id="collections" role="group" aria-label="Language collection">
        <For each={Object.keys(collections)}>
          {(name) => (
            <button
              data-collection={name}
              disabled={locked()}
              aria-pressed={collectionOf(language()) === name ? "true" : "false"}
              onClick={() => collectionOf(language()) !== name && select(lastUsed()[name]!)}
            >
              {name}
            </button>
          )}
        </For>
      </div>
      <button
        id="language-toggle"
        ref={toggle}
        disabled={locked()}
        aria-controls="language-options"
        aria-expanded={open() ? "true" : "false"}
        aria-label={"Switch language, " + subject().name}
        onClick={() => openMenu(open() ? undefined : "languages")}
      >
        <span>{subject().name}</span>
        <Icon name="chevron" />
      </button>
      <nav id="language-options" aria-label="Lesson language" class="flex" ref={nav}>
        <For each={Object.entries(collections)}>
          {([label, group]) => (
            <div role="group" aria-label={label}>
              <span class="collection-title">{label}</span>
              <For each={Object.keys(group) as Language[]}>
                {(key) => (
                  <button
                    data-language={key}
                    disabled={locked()}
                    aria-pressed={language() === key ? "true" : "false"}
                    onClick={() => {
                      if (open()) toggle.focus();
                      select(key);
                    }}
                  >
                    {languages[key].name}
                    <Icon name="tick" />
                  </button>
                )}
              </For>
            </div>
          )}
        </For>
      </nav>
    </div>
  );
}

export function Header() {
  const title = () => (sidebar() ? "Hide history" : "Show history");
  return (
    <header>
      <div class="flex items-center gap-2">
        <button
          id="toggle-history"
          title={title()}
          aria-label={title()}
          aria-expanded={sidebar() ? "true" : "false"}
          aria-controls="history"
          onClick={() => {
            if (!sidebar()) recover();
            openSidebar(!sidebar());
          }}
        >
          <Icon name="sidebar" />
        </button>
        <span class="brand">Lingua</span>
      </div>
      <Languages />
      <div class="actions flex items-center">
        <Theme />
        <button
          id="reset"
          title="New lesson"
          aria-label="New lesson"
          aria-haspopup="dialog"
          class="flex items-center gap-2"
          disabled={locked()}
          inert={recording()}
          onClick={newLesson}
        >
          <Icon name="plus" />
          <span>New lesson</span>
        </button>
      </div>
    </header>
  );
}
