import { defaultVoices, exampleVoices, sampleFile } from "../src/example-voices";
import { hasLinguaVoice, isLanguage, type Language } from "../src/languages";
import {
  defaultSpeaker,
  englishSample,
  englishSampleFile,
  isKokoroSpeaker,
  speakers,
} from "../src/voices";

export function setupVoices(language: HTMLSelectElement, stopComparison: () => void) {
  const root = document.documentElement;
  const owner = root.dataset.access === "owner";
  const feedback = document.getElementById("feedback")!;
  const get = (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const theme = get("lingua-theme");
  root.dataset.theme =
    theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  document.querySelector<HTMLAnchorElement>("#back")!.hash = location.hash;
  const current = location.hash.slice(1).split("/")[0] ?? "";
  language.value = isLanguage(current) ? current : "norse";

  const dialog = document.querySelector("dialog")!;
  const unlock = document.getElementById("unlock")!;
  unlock.hidden = root.dataset.access !== "locked";
  unlock.onclick = () => dialog.showModal();
  document.getElementById("cancel")!.onclick = () => dialog.close();
  const login = document.querySelector<HTMLFormElement>("#login")!;
  const logout = document.querySelector<HTMLFormElement>("#logout")!;
  logout.hidden = !owner;
  logout.action += location.hash;
  const markOwnerChange = () => {
    try {
      localStorage.setItem("lingua-owner-changed", String(Date.now()));
    } catch {}
  };
  logout.onsubmit = markOwnerChange;
  login.onsubmit = async (event) => {
    event.preventDefault();
    const error = login.querySelector("p")!;
    try {
      const password = login.querySelector("input")!;
      const response = await fetch(login.action, {
        method: "POST",
        body: new URLSearchParams({ password: password.value }),
      });
      if (response.ok && response.redirected) {
        markOwnerChange();
        return location.reload();
      }
      error.textContent =
        response.status === 429 ? "Try again in a minute." : "Check your password.";
      password.select();
    } catch {
      error.textContent = "Couldn’t connect. Try again.";
    }
  };

  let active: AbortController | undefined;
  const previewBlobs = new Map<string, Blob>();
  function stopSample() {
    active?.abort();
    active = undefined;
  }
  window.addEventListener("pagehide", stopSample);
  document.addEventListener(
    "play",
    (event) => {
      if (event.target instanceof HTMLAudioElement) stopSample();
    },
    true,
  );

  async function preview(button: HTMLButtonElement, name: string, file: string, speaker: string) {
    const playing = button.getAttribute("aria-pressed") === "true";
    stopSample();
    if (playing) return;
    stopComparison();
    const audio = new Audio();
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    button.setAttribute("aria-pressed", "true");
    button.ariaLabel = "Stop " + name;
    feedback.textContent = "";
    signal.onabort = () => {
      audio.pause();
      if (audio.src.startsWith("blob:")) URL.revokeObjectURL(audio.src);
      button.setAttribute("aria-pressed", "false");
      button.ariaLabel = "Preview " + name;
    };
    audio.onended = () => controller.abort();
    try {
      if (file) audio.src = "/speech/" + file;
      else {
        let clip = previewBlobs.get(speaker);
        if (!clip) {
          const response = await fetch("/narrate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ speaker, text: englishSample }),
            signal,
          });
          if (response.status === 403) return location.reload();
          if (!response.ok) throw Error();
          clip = await response.blob();
          previewBlobs.set(speaker, clip);
        }
        if (signal.aborted) return;
        audio.src = URL.createObjectURL(clip);
      }
      await audio.play();
    } catch {
      if (!signal.aborted) feedback.textContent = "Couldn’t play " + name + ". Try again.";
      controller.abort();
    }
  }

  function choice(list: HTMLElement, id: string, name: string, hint: string, file: string) {
    const template = document.querySelector<HTMLTemplateElement>("#choice")!;
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const listen = row.querySelector<HTMLButtonElement>(".listen")!;
    listen.ariaLabel = "Preview " + name;
    listen.onclick = () => void preview(listen, name, file, id);
    const select = row.querySelector<HTMLButtonElement>(".select")!;
    select.value = id;
    select.querySelector("b")!.textContent = name;
    select.querySelector("small")!.textContent = hint;
    list.append(row);
  }

  function bind(
    section: HTMLElement,
    saved: string | null,
    fallback: string,
    save: (id: string) => void,
  ) {
    const buttons = [...section.querySelectorAll<HTMLButtonElement>(".select")];
    function mark(id: string) {
      for (const button of buttons)
        button.setAttribute("aria-pressed", String(button.value === id));
    }
    mark(buttons.find((b) => b.value === saved)?.value ?? fallback);
    for (const button of buttons) {
      button.onclick = () => {
        try {
          save(button.value);
          mark(button.value);
          feedback.textContent = "";
        } catch {
          feedback.textContent = "Allow browser storage to save voice settings.";
        }
      };
    }
  }

  const english = document.getElementById("english")!;
  const paid = document.createElement("div");
  if (owner) {
    paid.className = "choices";
    const title = document.createElement("h3");
    title.textContent = "Deepgram Aura-2 · Paid";
    document.getElementById("paid")!.append(title, paid);
  }
  for (const [id, { name, hint }] of Object.entries(speakers)) {
    if (isKokoroSpeaker(id)) {
      choice(
        english,
        id,
        name + (id === defaultSpeaker ? " · Default" : ""),
        hint,
        englishSampleFile(id),
      );
    } else if (owner) choice(paid, id, name, hint, "");
  }
  bind(english.closest("section")!, get("lingua-speaker"), defaultSpeaker, (id) =>
    localStorage.setItem("lingua-speaker", id),
  );

  function lesson() {
    stopSample();
    const key = language.value as Language;
    const list = document.getElementById("examples")!;
    list.replaceChildren();
    for (const [id, { name, hint }] of exampleVoices(key)) {
      choice(list, id, name, hint, sampleFile(key, id));
    }
    if (hasLinguaVoice(key))
      choice(list, "device", "Device", "Lingua Neural · Offline", key + "-lingua.wav");
    choice(list, "basic", "Basic", "eSpeak NG · Offline", key + ".wav");
    const engineKey = "lingua-engine-" + key;
    const voiceKey = "lingua-example-" + key;
    const mode = get(engineKey) ?? (hasLinguaVoice(key) ? get("lingua-engine") : null);
    const selected = mode === "basic" || mode === "device" ? mode : get(voiceKey);
    bind(list, selected, defaultVoices[key], (id) => {
      const cloud = id !== "device" && id !== "basic";
      if (cloud) localStorage.setItem(voiceKey, id);
      localStorage.setItem(engineKey, cloud ? "cloud" : id);
    });
  }
  language.addEventListener("change", lesson);
  lesson();
}
