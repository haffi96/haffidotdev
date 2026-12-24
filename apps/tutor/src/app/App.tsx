import { createEffect, onSettled, Show } from "solid-js";
import { call } from "./call";
import { Call } from "./CallScreen";
import { Composer } from "./Composer";
import { Header, syncTheme } from "./Header";
import { fitSidebar, narrow, recover } from "./history";
import { DeleteDialog, NewLesson, Sidebar } from "./Lessons";
import { language, messages, openFirstLesson, recording } from "./lesson";
import { Practice } from "./Practice";
import { Messages } from "./Messages";
import { setPlaybackLanguage, stop, syncPlaybackSettings } from "./playback";
import { Landscape, Scenes, stored } from "./ui";
import { VoicePicker } from "./VoicePicker";
import { enginesOpen, menu, openMenu, setEnginesOpen, view } from "./view";
import { Welcome } from "./Welcome";

// Each menu and its button share a data-menu value. Anything outside closes it,
// except the voice picker, which opens on top of the playback settings.
function dismissMenus(event: Event) {
  const target = event.target as Element;
  if (target.closest?.("#speaker-picker")) return;
  if (enginesOpen() && !target.closest?.("#player-picker")) setEnginesOpen(false);
  const open = menu();
  if (open && !target.closest?.(`[data-menu="${open}"]`)) openMenu();
}

function escape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog:modal")) return;
  if (enginesOpen()) {
    setEnginesOpen(false);
    document.getElementById("mode")?.focus();
    return;
  }
  const open = menu();
  if (!open) return;
  openMenu();
  document.getElementById(open === "playback" ? "settings" : "language-toggle")?.focus();
}

export function App() {
  createEffect(language, (language) => {
    document.documentElement.dataset.language = language;
  });

  onSettled(() => {
    const listening = new AbortController();
    const { signal } = listening;
    document.addEventListener("pointerdown", dismissMenus, { signal });
    document.addEventListener("focusin", dismissMenus, { signal });
    document.addEventListener("keydown", escape, { signal });
    narrow.addEventListener("change", fitSidebar, { signal });
    narrow.addEventListener("change", () => openMenu(), { signal });
    window.addEventListener("online", recover, { signal });
    document.addEventListener("visibilitychange", () => document.hidden || recover(), { signal });
    const ownerMark = stored("lingua-owner-changed");
    window.addEventListener("pagehide", stop, { signal });
    // Sync preferences on bfcache restore without reloading unless owner access changed.
    window.addEventListener(
      "pageshow",
      (event) => {
        if (!event.persisted) return;
        if (stored("lingua-owner-changed") !== ownerMark) {
          location.reload();
          return;
        }
        syncTheme();
        syncPlaybackSettings();
      },
      { signal },
    );
    setPlaybackLanguage(language());
    openFirstLesson();
    return () => listening.abort();
  });

  return (
    <>
      <Scenes />
      {/* The call covers the lesson, which keeps its scroll position and draft. */}
      <div id="page" inert={!!call()}>
        <Header />
        <div id="workspace">
          <Sidebar />
          <main class="flex flex-col">
            <Show when={language() === "chakobsa" && messages().length > 0}>
              <Landscape language="chakobsa" />
            </Show>
            <section
              id="thread"
              aria-label="Lesson"
              tabindex="0"
              inert={recording()}
              ref={(element) => (view.thread = element)}
            >
              <Show when={!messages().length}>
                <Welcome />
              </Show>
              <Messages />
            </section>
            <Composer />
          </main>
        </div>
      </div>
      <Practice />
      <VoicePicker />
      <NewLesson />
      <DeleteDialog />
      <Call />
    </>
  );
}
