import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { collections, languages, type Language, type LessonSummary } from "../languages";
import {
  deleteFailed, deleteLesson, filter, lessons, loading, narrow, openSidebar, refresh, search,
  setFilter, setSearch, sidebar, subjects, unavailable,
} from "./history";
import { forget, lesson, locked, recording, select } from "./lesson";
import { Dialog, Icon, SceneCard } from "./ui";
import { view } from "./view";

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dateFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const dateYearFmt = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function dateLabel(timestamp: number) {
  const now = new Date();
  const date = new Date(timestamp);
  if (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  )
    return timeFmt.format(date);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  )
    return "Yesterday";
  return (date.getFullYear() === now.getFullYear() ? dateFmt : dateYearFmt).format(date);
}

let create: HTMLDialogElement;
let remove: HTMLDialogElement;
const [doomed, setDoomed] = createSignal<LessonSummary>();
const [deleting, setDeleting] = createSignal(false);

export const newLesson = () => create.showModal();

function Entry(props: { item: LessonSummary }) {
  const name = () => languages[props.item.language].name;
  return (
    <div class="entry" data-subject={props.item.language}>
      <button
        class="resume"
        aria-current={lesson().session === props.item.id ? "true" : "false"}
        title={"Resume " + name() + " · " + props.item.title}
        onClick={() => {
          if (narrow.matches) closeSidebar();
          select(props.item.language, props.item.id);
        }}
      >
        <span class="meta flex items-center gap-2">
          <span>{name()}</span>
          <time datetime={new Date(props.item.updated).toISOString()}>
            {dateLabel(props.item.updated)}
          </time>
        </span>
        <span class="entry-title" dir="auto">
          {props.item.title}
        </span>
      </button>
      <button
        class="remove"
        title="Delete lesson"
        aria-label={"Delete " + name() + " lesson · " + props.item.title}
        onClick={() => {
          setDoomed(props.item);
          remove.showModal();
        }}
      >
        <Icon name="trash" />
      </button>
    </div>
  );
}

function closeSidebar() {
  openSidebar(false);
  document.getElementById("toggle-history")?.focus();
}

export function Sidebar() {
  let panel!: HTMLDialogElement;
  const indexed = createMemo(() =>
    lessons().map((item) => ({ item, lower: item.title.toLocaleLowerCase() })),
  );
  const matches = createMemo(() => {
    const query = search().trim().toLocaleLowerCase();
    const activeFilter = filter();
    return indexed()
      .filter(
        ({ item, lower }) =>
          (activeFilter === "all" || item.language === activeFilter) &&
          (!query || lower.includes(query)),
      )
      .map(({ item }) => item);
  });
  const missing = createMemo(() =>
    unavailable().filter((key) => filter() === "all" || filter() === key),
  );
  const hint = () => {
    if (deleteFailed()) return "Couldn’t delete the lesson. Please try again.";
    if (missing().length === subjects.length) return "Couldn’t refresh history.";
    if (missing().length)
      return "Couldn’t refresh " + missing().map((key) => languages[key].name).join(" and ") + " history.";
    if (loading()) return "Loading lessons…";
    if (!lessons().length) return "Your first message or spoken question will appear here.";
    return matches().length ? "" : "No matching lessons. Try another language or search.";
  };
  // The same dialog is a fixed column on wide screens and a modal drawer on small ones.
  createEffect(sidebar, (open) => {
    if (panel.open) panel.close();
    if (!open) return;
    if (narrow.matches) panel.showModal();
    else panel.open = true;
  });
  return (
    <Dialog id="history" title="history-title" ref={(element) => (panel = element)} onDismiss={closeSidebar}>
      <div class="flex items-center justify-between">
        <h2 id="history-title">Lesson history</h2>
        <button class="dismiss" id="hide-history" aria-label="Hide history" onClick={closeSidebar}>
          <Icon name="close" />
        </button>
      </div>
      <label class="search-box flex items-center gap-2">
        <Icon name="search" />
        <input
          id="search"
          type="search"
          aria-label="Search lesson titles"
          placeholder="Search lessons"
          value={search()}
          onInput={(event) => setSearch(event.currentTarget.value)}
        />
      </label>
      <div id="filters" role="group" aria-label="Filter lesson history" class="flex">
        <For each={["all", ...subjects] as (Language | "all")[]}>
          {(key) => (
            <button aria-pressed={filter() === key ? "true" : "false"} onClick={() => setFilter(key)}>
              {key === "all" ? "All" : languages[key].name}
            </button>
          )}
        </For>
      </div>
      <Show when={matches().length}>
        <p class="resume-hint">Select a lesson to continue.</p>
      </Show>
      <div id="entries" aria-label="Saved lessons" inert={locked() || recording()}>
        <For each={matches()} keyed={(item) => item.id}>
          {(item) => <Entry item={item()} />}
        </For>
      </div>
      <div id="history-hint" role="status" hidden={!hint()}>
        {hint()}
        <Show when={missing().length && !deleteFailed()}>
          <button onClick={() => void refresh()}>Retry</button>
        </Show>
      </div>
      <p class="storage-hint flex items-center gap-2">
        <Icon name="storage" />
        History is tied to this browser.
      </p>
    </Dialog>
  );
}

export function NewLesson() {
  const close = () => create.close();
  function start(language: Language) {
    close();
    setSearch("");
    setFilter("all");
    select(language, crypto.randomUUID());
    view.text.focus();
  }
  return (
    <Dialog
      id="new-lesson"
      class="sheet"
      title="new-title"
      hint="new-hint"
      ref={(element) => (create = element)}
      onDismiss={close}
    >
      <button class="dismiss" aria-label="Close" onClick={close}>
        <Icon name="close" />
      </button>
      <h2 id="new-title">New lesson</h2>
      <p id="new-hint">Pick a language to start fresh. Your previous lessons stay in history.</p>
      <For each={Object.entries(collections)}>
        {([label, group]) => (
          <>
            <h3 class="collection-title">{label}</h3>
            <div class="cards" data-collection={label}>
              <For each={Object.keys(group) as Language[]}>
                {(key) => (
                  <button class="card" data-subject={key} onClick={() => start(key)}>
                    <SceneCard language={key} />
                    <span>
                      {languages[key].name}
                      <small>{languages[key].hint}</small>
                    </span>
                  </button>
                )}
              </For>
            </div>
          </>
        )}
      </For>
    </Dialog>
  );
}

export function DeleteDialog() {
  const close = () => {
    if (!deleting()) remove.close();
  };
  async function confirm() {
    const item = doomed();
    if (!item || deleting()) return;
    setDeleting(true);
    const deleted = await deleteLesson(item);
    setDeleting(false);
    remove.close();
    if (deleted) forget(item);
  }
  return (
    <Dialog
      id="delete-lesson"
      class="sheet"
      title="delete-title"
      hint="delete-note"
      inert={deleting()}
      ref={(element) => (remove = element)}
      onDismiss={close}
    >
      <button class="dismiss" aria-label="Close" onClick={close}>
        <Icon name="close" />
      </button>
      <h2 id="delete-title">Delete lesson?</h2>
      <p id="delete-note">
        This permanently removes <strong dir="auto">{doomed()?.title}</strong> and all its messages.
      </p>
      <div class="flex gap-2 justify-end">
        <button id="keep" onClick={close}>
          Cancel
        </button>
        <button id="delete" disabled={deleting()} onClick={() => void confirm()}>
          Delete lesson
        </button>
      </div>
    </Dialog>
  );
}
