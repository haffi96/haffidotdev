import { isLanguage, languages, type Language, type LessonSummary } from "./languages";

const byId = (id: string) => document.getElementById(id)!;
const sidebar = document.querySelector<HTMLDialogElement>("#history")!;
const toggle = byId("toggle-history");
const narrow = matchMedia("(max-width: 960px)");
const search = document.querySelector<HTMLInputElement>("#search")!;
const filters = document.querySelectorAll<HTMLButtonElement>("[data-filter]");
const entries = byId("entries");
const hint = byId("history-hint");
const template = document.querySelector<HTMLTemplateElement>("#entry")!;
const create = document.querySelector<HTMLDialogElement>("#new-lesson")!;
const remove = document.querySelector<HTMLDialogElement>("#delete-lesson")!;

let expanded = true;
try {
  expanded = localStorage.getItem("lingua-sidebar") !== "closed";
} catch {}

function panel(open: boolean) {
  if (sidebar.open) sidebar.close();
  if (open) {
    if (narrow.matches) sidebar.showModal();
    else sidebar.open = true;
  }
  toggle.setAttribute("aria-expanded", String(open));
  toggle.title = open ? "Hide history" : "Show history";
  toggle.setAttribute("aria-label", toggle.title);
}
function setOpen(open: boolean) {
  panel(open);
  if (!narrow.matches) {
    expanded = open;
    try {
      localStorage.setItem("lingua-sidebar", open ? "open" : "closed");
    } catch {}
  }
  if (!open) toggle.focus();
}

function setupDialog(dialog: HTMLDialogElement, close: () => void) {
  dialog.querySelector<HTMLButtonElement>(".dismiss")!.onclick = close;
  dialog.oncancel = (event) => {
    event.preventDefault();
    close();
  };
  dialog.onclick = (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom
    )
      close();
  };
}
setupDialog(sidebar, () => setOpen(false));
setupDialog(create, () => create.close());
setupDialog(remove, () => {
  if (!remove.inert) remove.close();
});
byId("keep").onclick = () => remove.close();

narrow.onchange = () => panel(!narrow.matches && expanded);
panel(!narrow.matches && expanded);

function dateLabel(timestamp: number) {
  const today = new Date();
  const date = new Date(timestamp);
  if (date.toDateString() === today.toDateString())
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Yesterday";
  return date.toLocaleDateString([], {
    day: "numeric",
    month: "short",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

export function lessonHistory(
  open: (language: Language, id: string) => void,
  deleted: (lesson: LessonSummary) => void,
) {
  let lessons: LessonSummary[] = [];
  let filter = "all";
  let selected = "";
  const subjects = Object.keys(languages).filter(isLanguage);
  let unavailable: Language[] = [];
  let revision = 0;
  let loading = true;
  let pending: LessonSummary | undefined;
  function render() {
    const query = search.value.trim().toLocaleLowerCase();
    const matches = lessons.filter(
      (item) =>
        (filter === "all" || item.language === filter) && item.title.toLocaleLowerCase().includes(query),
    );
    const rows = matches.map((item) => {
      const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
      const resume = row.querySelector<HTMLButtonElement>(".resume")!;
      const trash = row.querySelector<HTMLButtonElement>(".remove")!;
      const name = languages[item.language].name;
      row.dataset.subject = item.language;
      row.dataset.id = item.id;
      resume.setAttribute("aria-current", String(selected === item.id));
      resume.title = "Resume " + name + " · " + item.title;
      resume.querySelector(".meta span")!.textContent = name;
      const time = resume.querySelector("time")!;
      time.dateTime = new Date(item.updated).toISOString();
      time.textContent = dateLabel(item.updated);
      resume.querySelector(".entry-title")!.textContent = item.title;
      resume.onclick = () => {
        if (narrow.matches) setOpen(false);
        open(item.language, item.id);
      };
      trash.setAttribute("aria-label", "Delete " + name + " lesson · " + item.title);
      trash.onclick = () => {
        pending = item;
        byId("deleting").textContent = item.title;
        remove.showModal();
      };
      return row;
    });
    entries.replaceChildren(...rows);
    const missing = unavailable.filter((key) => filter === "all" || filter === key);
    hint.textContent = missing.length
      ? missing.length === subjects.length
        ? "Couldn’t refresh history."
        : "Couldn’t refresh " + missing.map((key) => languages[key].name).join(" and ") + " history."
      : loading
        ? "Loading lessons…"
        : !lessons.length
          ? "Your first message or spoken question will appear here."
          : !matches.length
            ? "No matching lessons. Try another language or search."
            : "";
    if (missing.length) {
      const retry = document.createElement("button");
      retry.textContent = "Retry";
      retry.onclick = () => void refresh();
      hint.append(retry);
    }
    hint.hidden = !hint.textContent;
  }

  async function refresh() {
    // A retry or deletion must win over an older request finishing late.
    const request = ++revision;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch("/history", {
          cache: "no-store",
          signal: AbortSignal.timeout(6000),
        });
        if (!response.ok) throw new Error();
        const data: LessonSummary[] = await response.json();
        if (request !== revision) return;
        unavailable = (response.headers.get("X-Lingua-Unavailable") ?? "").split(",").filter(isLanguage);
        // Keep the last good rows for failed languages only. A successful empty
        // result means the lesson was deleted and must disappear from the drawer.
        lessons = [...data, ...lessons.filter((item) => unavailable.includes(item.language))].sort(
          (a, b) => b.updated - a.updated,
        );
      } catch {
        if (request !== revision) return;
        unavailable = subjects;
      }
      if (!unavailable.length || attempt === 1) break;
      await new Promise((resolve) => window.setTimeout(resolve, 400));
      if (request !== revision) return;
    }
    loading = false;
    render();
  }

  function recover() {
    if (unavailable.length) void refresh();
  }
  toggle.onclick = () => {
    setOpen(!sidebar.open);
    if (sidebar.open) recover();
  };
  window.addEventListener("online", recover);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) recover();
  });
  function setFilter(value: string) {
    filter = value;
    filters.forEach((button) =>
      button.setAttribute("aria-pressed", String(button.dataset.filter === value)),
    );
    render();
  }
  filters.forEach((button) => (button.onclick = () => setFilter(button.dataset.filter!)));
  search.oninput = render;
  byId("reset").onclick = () => create.showModal();
  create.querySelectorAll<HTMLButtonElement>("[data-subject]").forEach(
    (button) =>
      (button.onclick = () => {
        const language = button.dataset.subject!;
        if (!isLanguage(language)) return;
        create.close();
        search.value = "";
        setFilter("all");
        open(language, crypto.randomUUID());
        document.querySelector("textarea")!.focus();
      }),
  );
  const deleteButton = document.querySelector<HTMLButtonElement>("#delete")!;
  deleteButton.onclick = async () => {
    if (!pending || deleteButton.disabled) return;
    const item = pending;
    deleteButton.disabled = true;
    remove.inert = true;
    try {
      const response = await fetch("/lesson/" + item.language + "?session=" + item.id, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error();
      revision++;
      lessons = lessons.filter((lesson) => lesson.id !== item.id);
      remove.close();
      render();
      deleted(item);
    } catch {
      remove.close();
      hint.hidden = false;
      hint.textContent = "Couldn’t delete the lesson. Please try again.";
    } finally {
      deleteButton.disabled = false;
      remove.inert = false;
    }
  };
  render();
  return {
    refresh,
    latest(language: Language) {
      return lessons.find((item) => item.language === language)?.id;
    },
    has(language: Language, id: string) {
      return lessons.some((item) => item.language === language && item.id === id);
    },
    select(id: string) {
      selected = id;
      for (const row of entries.querySelectorAll(".resume")) {
        row.setAttribute("aria-current", String(row.parentElement?.dataset.id === id));
      }
    },
  };
}
