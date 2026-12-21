import { lessonHistory } from "./history";
import { startCall } from "./call";
import { noteDuration } from "./voice-note";
import { record, type Recording } from "./recorder";
import { forgetRecordings, saveRecording, voicePlayer } from "./voice-player";
import { closePicker, play, renderReply, stop, selectedSpeaker } from "./playback";
import { isLanguage, languages, lessonId, type Language, type Message } from "./languages";

const byId = (id: string) => document.getElementById(id)!;
const text = document.querySelector("textarea")!;
const touchInput = matchMedia("(pointer: coarse)");
const thread = byId("thread");
const messages = byId("messages");
const status = byId("status");
const tabs = document.querySelectorAll<HTMLButtonElement>("nav button");
const [saved = "", savedId = ""] = location.hash.slice(1).split("/");
let language: Language = isLanguage(saved) ? saved : "norse";
let busy = false;
let session = "";
const drafts = new Map<string, string>();
const active = new Map<Language, string>();
const shelf = lessonHistory(select, (item) => {
  void forgetRecordings(item.id);
  drafts.delete(item.id);
  if (active.get(item.language) === item.id) active.delete(item.language);
  if (language === item.language && session === item.id) {
    text.value = "";
    select(language, crypto.randomUUID());
  }
});

const languageToggle = byId("language-toggle");
const settings = byId("settings");
const playback = byId("playback");
function closeMenus() {
  closePicker();
  languageToggle.setAttribute("aria-expanded", "false");
  settings.setAttribute("aria-expanded", "false");
  playback.hidden = true;
}
languageToggle.onclick = () => {
  const open = languageToggle.getAttribute("aria-expanded") !== "true";
  closeMenus();
  if (open) {
    languageToggle.setAttribute("aria-expanded", "true");
    document.querySelector<HTMLButtonElement>('nav [aria-pressed="true"]')?.focus();
  }
};
settings.onclick = () => {
  const open = playback.hidden;
  closeMenus();
  if (open) {
    playback.hidden = false;
    settings.setAttribute("aria-expanded", "true");
    byId("speaker").focus({ preventScroll: true });
  }
};
function dismissMenus(event: Event) {
  const target = event.target as Node;
  if (
    !playback.hidden &&
    (settings.contains(target) || playback.contains(target) || byId("speaker-picker").contains(target))
  )
    return;
  if (languageToggle.getAttribute("aria-expanded") === "true" && byId("languages").contains(target))
    return;
  closeMenus();
}
document.addEventListener("pointerdown", dismissMenus);
document.addEventListener("focusin", dismissMenus);
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog:modal")) return;
  const trigger = !playback.hidden ? settings : languageToggle;
  if (trigger.getAttribute("aria-expanded") === "true") {
    closeMenus();
    trigger.focus();
  }
});
matchMedia("(max-width: 700px)").onchange = closeMenus;

// Keep a short draft on one line, including after inserting a lesson prompt
// or restoring a draft. Longer messages scroll once the composer reaches its cap.
function fitDraft() {
  const typing = byId("typing");
  typing.classList.remove("multiline");
  text.style.height = "auto";
  // Give long drafts the full width instead of squeezing them between buttons.
  if (text.value && text.scrollHeight > 64) typing.classList.add("multiline");
  text.style.height = text.scrollHeight + "px";
}
text.addEventListener("input", fitDraft);
let draftWidth = 0;
new ResizeObserver(([entry]) => {
  if (entry && entry.contentRect.width !== draftWidth) {
    draftWidth = entry.contentRect.width;
    fitDraft();
  }
}).observe(text.form!);

// Let the lesson scroll behind the floating composer, with enough room at
// the end to clear playback controls, special characters and long drafts.
new ResizeObserver(([entry]) => {
  if (!entry || !entry.target.clientHeight) return;
  const atEnd = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 2;
  thread.style.setProperty("--composer-height", entry.target.getBoundingClientRect().height + "px");
  if (atEnd) thread.scrollTop = thread.scrollHeight;
}).observe(byId("composer"));

const theme = byId("theme");
const systemDark = matchMedia("(prefers-color-scheme: dark)");
function setTheme(dark: boolean) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  theme.title = dark ? "Switch to light mode" : "Switch to dark mode";
  theme.setAttribute("aria-label", theme.title);
}

let preference: string | null = null;
try {
  preference = localStorage.getItem("scribe-theme");
} catch {
  // Storage may be disabled in a private browsing window.
}
if (preference === "dark" || preference === "light") setTheme(preference === "dark");
else {
  setTheme(systemDark.matches);
  systemDark.onchange = () => setTheme(systemDark.matches);
}
theme.onclick = () => {
  systemDark.onchange = null;
  setTheme(document.documentElement.dataset.theme !== "dark");
  try {
    localStorage.setItem("scribe-theme", document.documentElement.dataset.theme!);
  } catch {
    // Keep the choice for the current page.
  }
};

function bubble({ role, text, voice }: Message, pending?: Blob) {
  const item = document.createElement("article");
  item.className = role;
  const label = document.createElement("strong");
  if (voice) label.className = "sr-only";
  label.textContent = role === "user" ? "You" : "Scribe";
  const body = document.createElement("p");
  body.dir = "auto";
  item.append(label);
  if (voice) item.append(voicePlayer(session, voice, stop, pending));
  if (text) item.append(body);
  if (role === "assistant") item.append(renderReply(body, language, text));
  else body.textContent = text;
  messages.append(item);
}

function show(history: Message[]) {
  stop();
  byId("welcome").hidden = history.length > 0;
  messages.replaceChildren();
  for (const message of history) bubble(message);
  thread.scrollTop = history.length ? thread.scrollHeight : 0;
}

function lock(active: boolean) {
  busy = active;
  byId("entries").inert = active;
  document
    .querySelectorAll<HTMLButtonElement>("nav button, #language-toggle, #reset, main button:not(.voice-message button)")
    .forEach((button) => (button.disabled = active));
  text.readOnly = active;
}

async function lesson(method: "GET" | "POST", body?: string, recording?: Recording) {
  if (busy) return;
  stop();
  closeMenus();
  lock(true);
  status.textContent = recording ? "Scribe is listening…" : method === "POST" ? "Scribe is writing…" : "";
  let payload: string | FormData | undefined = body;
  if (recording || body) {
    byId("welcome").hidden = true;
    if (recording) {
      payload = new FormData();
      payload.set("caption", body ?? "");
      payload.set("spoken", recording.spoken);
      payload.set("audio", recording.audio, "voice.wav");
      const voice = { id: "", transcript: "", seconds: noteDuration(recording.audio.size) };
      bubble({ role: "user", text: body ?? "", voice }, recording.audio);
    } else bubble({ role: "user", text: body! });
    thread.scrollTop = thread.scrollHeight;
    text.value = "";
    fitDraft();
    if (touchInput.matches) text.blur();
  }
  let failure;
  try {
    const response = await fetch("/lesson/" + language + "?session=" + session, { method, body: payload });
    if (response.status === 429) failure = "Message limit reached. Try again in a minute.";
    if (response.status === 400) failure = await response.text();
    if (!response.ok) throw new Error();
    const history: Message[] = await response.json();
    let saved = true;
    if (recording) {
      const voice = history.slice().reverse().find((m) => m.role === "user")?.voice;
      if (!voice) throw new Error();
      saved = await saveRecording(session, voice.id, recording.audio);
    }
    show(history);
    status.textContent = saved ? "" : "Recording available until you close or reload this tab.";
  } catch {
    stop();
    if (body || recording) {
      messages.lastElementChild?.remove();
      byId("welcome").hidden = messages.childElementCount > 0;
      text.value = body ?? "";
      fitDraft();
    }
    status.textContent =
      failure ||
      (method === "POST"
        ? "No reply received. Your message is ready to retry."
        : "Couldn’t load the lesson. Select the language to retry.");
    if (recording) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "Retry voice message";
      retry.onclick = () => void lesson("POST", text.value.trim(), recording);
      status.append(" ", retry);
    }
  } finally {
    if (method === "POST") await shelf.refresh();
    lock(false);
    if (method === "POST" && !touchInput.matches) text.focus();
  }
}

function select(next: Language, id = active.get(next) ?? shelf.latest(next) ?? crypto.randomUUID()) {
  if (busy) return;
  stop();
  status.textContent = "";
  if (session && text.value) drafts.set(session, text.value);
  else drafts.delete(session);
  session = id;
  active.set(next, session);
  shelf.select(session);
  language = next;
  history.replaceState(null, "", "#" + language + "/" + session);
  const subject = languages[language];
  closeMenus();
  languageToggle.querySelector("span")!.textContent = subject.name;
  languageToggle.setAttribute("aria-label", "Switch language, " + subject.name);
  document.documentElement.dataset.language = language;
  tabs.forEach((tab) => tab.setAttribute("aria-pressed", String(tab.dataset.language === language)));
  byId("greeting").textContent = subject.greeting;
  byId("meaning").textContent = subject.meaning;
  byId("voice").textContent =
    "Voice credits · " +
    (language === "norse"
      ? "Old Norse · approximate"
      : language === "farsi"
        ? "Persian"
        : "Classical Latin");
  byId("intro").textContent = subject.introduction;
  byId("reading").textContent = subject.reading;
  text.placeholder = "Message Scribe…";
  text.value = drafts.get(session) ?? "";
  fitDraft();
  byId("letters").replaceChildren(
    ...subject.letters.split(" ").map((letter) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = letter;
      button.onmousedown = (event) => event.preventDefault();
      button.onclick = () => {
        if (text.value.length < text.maxLength)
          text.setRangeText(letter, text.selectionStart, text.selectionEnd, "end");
        fitDraft();
        text.focus();
      };
      return button;
    }),
  );
  show([]);
  if (shelf.has(language, session) || session === savedId) void lesson("GET");
}

for (const tab of tabs) {
  tab.onclick = () => {
    if (languageToggle.getAttribute("aria-expanded") === "true") languageToggle.focus();
    const value = tab.dataset.language!;
    if (isLanguage(value)) select(value);
  };
}
document.querySelectorAll<HTMLButtonElement>("#ideas button").forEach((button, i) => {
  button.onclick = () => {
    const subject = languages[language];
    text.value = [
      "Teach me to introduce myself in " + subject.name + ". Let's practise together.",
      subject.passage + "\nGive me one hint and let me try translating this passage.",
      "Quiz me on three beginner words, one at a time. Give me a hint if I get stuck.",
    ][i]!;
    fitDraft();
    text.focus();
  };
});
text.form!.onsubmit = (event) => {
  event.preventDefault();
  if (text.value.trim()) void lesson("POST", text.value.trim());
};
text.onkeydown = (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    text.form!.requestSubmit();
  }
};
function voiceMode(active: boolean) {
  stop();
  closeMenus();
  busy = active;
  status.textContent = "";
  document
    .querySelectorAll<HTMLElement>("#languages, #reset, #thread, footer, #entries")
    .forEach((element) => (element.inert = active));
}

byId("mic").onclick = () => {
  if (busy) return;
  voiceMode(true);
  void record(language, (message, error) => {
    voiceMode(false);
    fitDraft();
    if (message) void lesson("POST", text.value.trim(), message);
    else {
      status.textContent = error ?? "";
      byId("mic").focus();
    }
  });
};
byId("call").onclick = () => {
  if (busy) return;
  voiceMode(true);
  startCall(language, session, selectedSpeaker(), async (notice) => {
    await shelf.refresh();
    voiceMode(false);
    await lesson("GET");
    if (notice) status.textContent = notice;
    byId("call").focus();
  });
};
const greeting = document.querySelector<HTMLButtonElement>("#listen")!;
greeting.onclick = () => play(greeting, language, languages[language].greeting);
const preview = document.querySelector<HTMLButtonElement>("#preview")!;
preview.onclick = () => {
  const phrase = text.value.slice(text.selectionStart, text.selectionEnd) || text.value;
  void play(preview, language, phrase.trim());
};
window.addEventListener("pagehide", stop);
lock(true);
void shelf.refresh().then(() => {
  lock(false);
  select(language, lessonId.test(savedId) ? savedId : undefined);
});
