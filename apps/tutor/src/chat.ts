import { startCall } from "./call";
import { record } from "./recorder";
import { play, renderExamples, stop } from "./playback";
import { isLanguage, languages, type Language, type Message } from "./languages";

const byId = (id: string) => document.getElementById(id)!;
const text = document.querySelector("textarea")!;
const thread = byId("thread");
const messages = byId("messages");
const status = byId("status");
const tabs = document.querySelectorAll<HTMLButtonElement>("nav button");
const saved = location.hash.slice(1);
let language: Language = isLanguage(saved) ? saved : "norse";
let busy = false;
const drafts = new Map<Language, string>();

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

function bubble({ role, text }: Message) {
  const item = document.createElement("article");
  item.className = role;
  const label = document.createElement("strong");
  label.textContent = role === "user" ? "You" : "Scribe";
  const body = document.createElement("p");
  if (role === "assistant") renderExamples(body, language, text);
  else body.textContent = text;
  body.dir = "auto";
  item.append(label, body);
  messages.append(item);
}

function show(history: Message[]) {
  byId("welcome").hidden = history.length > 0;
  messages.replaceChildren();
  for (const message of history) bubble(message);
  thread.scrollTop = history.length ? thread.scrollHeight : 0;
}

async function lesson(method: "GET" | "POST" | "DELETE", body?: string) {
  if (busy) return;
  stop();
  busy = true;
  const controls = document.querySelectorAll<HTMLButtonElement>("nav button, #reset, main button");
  controls.forEach((button) => (button.disabled = true));
  text.readOnly = true;
  status.textContent = method === "POST" ? "Scribe is writing…" : "";
  if (body) {
    byId("welcome").hidden = true;
    bubble({ role: "user", text: body });
    thread.scrollTop = thread.scrollHeight;
    text.value = "";
  }
  let failure;
  try {
    const response = await fetch("/lesson/" + language, { method, body });
    if (response.status === 429) failure = "Message limit reached. Try again in a minute.";
    if (response.status === 400) failure = await response.text();
    if (!response.ok) throw new Error();
    show(await response.json());
    status.textContent = "";
    if (method === "DELETE") text.value = "";
  } catch {
    if (body) {
      messages.lastElementChild?.remove();
      byId("welcome").hidden = messages.childElementCount > 0;
      text.value = body;
    }
    status.textContent =
      failure ||
      (method === "POST"
        ? "No reply received. Your message is ready to retry."
        : "Couldn’t load the lesson. Select the language to retry.");
  } finally {
    busy = false;
    controls.forEach((button) => (button.disabled = false));
    text.readOnly = false;
    if (method === "POST") text.focus();
  }
}

function select(next: Language) {
  if (busy) return;
  drafts.set(language, text.value);
  language = next;
  history.replaceState(null, "", "#" + language);
  const subject = languages[language];
  document.documentElement.dataset.language = language;
  tabs.forEach((tab) => tab.setAttribute("aria-pressed", String(tab.dataset.language === language)));
  byId("greeting").textContent = subject.greeting;
  byId("meaning").textContent = subject.meaning;
  byId("voice").textContent =
    language === "norse"
      ? "Old Norse · approximate"
      : language === "farsi"
        ? "Persian"
        : "Classical Latin";
  byId("intro").textContent = subject.introduction;
  byId("reading").textContent = subject.reading;
  text.placeholder = "Ask a question or write in " + subject.name + "…";
  text.value = drafts.get(language) ?? "";
  byId("letters").replaceChildren(
    ...subject.letters.split(" ").map((letter) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = letter;
      button.onclick = () => {
        if (text.value.length < text.maxLength)
          text.setRangeText(letter, text.selectionStart, text.selectionEnd, "end");
        text.focus();
      };
      return button;
    }),
  );
  show([]);
  void lesson("GET");
}

for (const tab of tabs) {
  tab.onclick = () => {
    const value = tab.dataset.language!;
    if (isLanguage(value)) select(value);
  };
}
byId("reset").onclick = () => {
  if (confirm("Delete the current " + languages[language].name + " conversation and start again?"))
    void lesson("DELETE");
};
document.querySelectorAll<HTMLButtonElement>("#ideas button").forEach((button, i) => {
  button.onclick = () => {
    const subject = languages[language];
    text.value = [
      "Teach me to introduce myself in " + subject.name + ". Let's practise together.",
      subject.passage + "\nGive me one hint and let me try translating this passage.",
      "Quiz me on three beginner words, one at a time. Give me a hint if I get stuck.",
    ][i]!;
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
  busy = active;
  status.textContent = "";
  document
    .querySelectorAll<HTMLElement>("nav, #reset, #thread, footer")
    .forEach((element) => (element.inert = active));
}

byId("mic").onclick = () => {
  if (busy) return;
  voiceMode(true);
  void record(language, text.value, (message, error) => {
    voiceMode(false);
    if (message) void lesson("POST", message);
    else {
      status.textContent = error ?? "";
      byId("mic").focus();
    }
  });
};
byId("call").onclick = () => {
  if (busy) return;
  voiceMode(true);
  startCall(language, async (notice) => {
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
select(language);
