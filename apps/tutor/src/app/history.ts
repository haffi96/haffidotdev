import { createSignal } from "solid-js";
import { isLanguage, languages, type Language, type LessonSummary } from "../languages";
import { stored, store } from "./ui";

export const subjects = Object.keys(languages).filter(isLanguage);
export const narrow = matchMedia("(max-width: 960px)");

// Lesson code reads the plain list right after a refresh. The signal drives the sidebar.
let current: LessonSummary[] = [];
const [lessons, publish] = createSignal<LessonSummary[]>([]);
const [unavailable, setUnavailable] = createSignal<Language[]>([]);
const [loading, setLoading] = createSignal(true);
const [deleteFailed, setDeleteFailed] = createSignal(false);
const [search, setSearch] = createSignal("");
const [filter, setFilter] = createSignal<Language | "all">("all");
export { deleteFailed, filter, lessons, loading, search, setFilter, setSearch, unavailable };

let revision = 0;
function setLessons(next: LessonSummary[]) {
  current = next;
  publish(next);
}

export function upsertLesson(item: LessonSummary) {
  setLessons(
    [item, ...current.filter((existing) => existing.id !== item.id)].sort(
      (a, b) => b.updated - a.updated,
    ),
  );
  setLoading(false);
}

export async function refresh() {
  // A retry or deletion must win over an older request finishing late.
  const request = ++revision;
  let missing: Language[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch("/history", {
        cache: "no-store",
        signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) throw new Error();
      const data: LessonSummary[] = await response.json();
      if (request !== revision) return;
      missing = (response.headers.get("X-Lingua-Unavailable") ?? "").split(",").filter(isLanguage);
      // Keep the last good rows for failed languages only. A successful empty
      // result means the lesson was deleted and must disappear from the drawer.
      setLessons(
        [...data, ...current.filter((item) => missing.includes(item.language))].sort(
          (a, b) => b.updated - a.updated,
        ),
      );
    } catch {
      if (request !== revision) return;
      missing = subjects;
    }
    if (!missing.length || attempt === 1) break;
    await new Promise((resolve) => window.setTimeout(resolve, 400));
    if (request !== revision) return;
  }
  setUnavailable(missing);
  setDeleteFailed(false);
  setLoading(false);
}

export function recover() {
  if (unavailable().length) void refresh();
}

export const latestLesson = (language: Language) =>
  current.find((item) => item.language === language)?.id;
export const hasLesson = (language: Language, id: string) =>
  current.some((item) => item.language === language && item.id === id);

export async function deleteLesson(item: LessonSummary) {
  try {
    const response = await fetch("/lesson/" + item.language + "?session=" + item.id, {
      method: "DELETE",
    });
    if (!response.ok) throw new Error();
    revision++;
    setLessons(current.filter((lesson) => lesson.id !== item.id));
    setDeleteFailed(false);
    return true;
  } catch {
    setDeleteFailed(true);
    return false;
  }
}

// Desktop remembers whether the sidebar is open. On small screens it is a drawer.
let expanded = stored("lingua-sidebar") !== "closed";
const [sidebar, setSidebar] = createSignal(!narrow.matches && expanded);
export { sidebar };
export function openSidebar(open: boolean) {
  setSidebar(open);
  if (narrow.matches) return;
  expanded = open;
  store("lingua-sidebar", open ? "open" : "closed");
}
export const fitSidebar = () => setSidebar(!narrow.matches && expanded);
