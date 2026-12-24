import { defaultSpeaker, kokoroSpeakers } from "../src/voices";
import { setupVoices } from "./settings";
import { kokoroStyles } from "../src/example-voices";
import { collections, languages, type Language } from "../src/languages";

interface Model {
  id: string;
  provider: string;
  name: string;
  language?: Language;
  voices: string[];
  rate?: number;
  missing?: string;
  ipa?: boolean;
}
type Clip = { url: string; time: number; cost: string };
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const base = location.pathname === "/settings/voices" ? "/settings/voices" : "";
const language = get<HTMLSelectElement>("language");
const phrase = get<HTMLTextAreaElement>("text");
const ipa = get<HTMLInputElement>("ipa");
const generate = get<HTMLButtonElement>("generate");
const play = get<HTMLButtonElement>("play");
const slow = get<HTMLInputElement>("slow");
const status = get("status");
const list = get("models");
const voiceNames = new Map<string, string>();
const clips = new Map<string, Clip>();
let models: Model[] = [];
let rows: ReturnType<typeof createRow>[] = [];
let busy = false;
let queue: HTMLAudioElement[] = [];
const current = () => language.value as Language;
const preference = () => "lingua.voice." + current();
const dollars = (value: number) =>
  value === 0
    ? "Free"
    : "$" + Number(value.toFixed(7)).toLocaleString("en-US", { maximumFractionDigits: 7 });
const text = () => phrase.value.trim();

async function post(path: string, body: unknown) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (base && response.status === 403) location.reload();
  if (!response.ok) throw Error(await response.text());
  return response;
}

function stop() {
  queue = [];
  for (const { audio } of rows) audio.pause();
  play.textContent = "Play in order";
}

function next() {
  const audio = queue.shift();
  if (!audio) return stop();
  audio.currentTime = 0;
  audio.play().catch(() => {
    stop();
    status.textContent = "Playback was blocked. Try the individual audio controls.";
  });
}

function createRow(model: Model) {
  const row = get<HTMLTemplateElement>("row").content.firstElementChild!.cloneNode(
    true,
  ) as HTMLElement;
  const enabled = row.querySelector("input")!;
  const select = row.querySelector("select")!;
  const custom = row.querySelector<HTMLInputElement>(".voice input")!;
  const audio = row.querySelector("audio")!;
  const pick = row.querySelector("button")!;
  const info = row.querySelector(".clip small")!;
  const hint = row.querySelector("span")!;
  const provider = base && model.provider === "Local" ? "Lingua" : model.provider;
  const label = model.name + " · " + provider;
  row.querySelector("b")!.textContent = model.name;
  row.querySelector("small")!.textContent = provider;
  enabled.ariaLabel = "Include " + label;
  enabled.checked = model.provider === "Local" && (!base || model.id === "basic");
  select.ariaLabel = "Voice for " + label;
  custom.ariaLabel = "Custom voice for " + label;
  audio.ariaLabel = label;
  const names = ["George", "Sarah", "Adam"];
  model.voices.forEach((v, i) =>
    select.add(
      new Option(
        model.provider === "ElevenLabs"
          ? (voiceNames.get(v) ?? names[i] ?? v)
          : (kokoroStyles[v as keyof typeof kokoroStyles] ?? v),
        v,
      ),
    ),
  );
  if (model.provider !== "Local") select.add(new Option("Custom voice…", ""));
  const index = current() === "quenya" ? 1 : current() === "klingon" ? 2 : 0;
  if (model.voices[index]) select.selectedIndex = index;
  if (base && model.id === "kokoro") {
    const preferred = localStorage.getItem("lingua-example-" + current());
    select.value =
      preferred && model.voices.includes(preferred)
        ? preferred
        : kokoroSpeakers[defaultSpeaker].style;
  }
  const voice = () => select.value || custom.value.trim();
  const identity = () => JSON.stringify([model.id, voice()]);
  const saved = localStorage.getItem(preference());
  if (saved) {
    const [id, v] = JSON.parse(saved);
    if (id === model.id) {
      if (model.voices.includes(v)) select.value = v;
      else if (model.provider !== "Local") {
        select.value = "";
        custom.value = v;
      }
    }
  }
  function request() {
    return {
      id: model.id,
      language: current(),
      text: text(),
      voice: voice(),
      ipa: model.ipa ? ipa.value.trim() : "",
    };
  }
  const key = () => JSON.stringify(request());
  function price() {
    const input = request().ipa;
    const count = Array.from(input || text()).length + (input ? 2 * input.split(/\s+/).length : 0);
    return model.rate == null ? undefined : (count * model.rate) / 1e6;
  }
  function refresh() {
    const clip = clips.get(key());
    const selected = identity() === localStorage.getItem(preference());
    pick.setAttribute("aria-pressed", String(selected));
    pick.textContent = selected ? "★ Saved" : "☆ Save";
    pick.disabled = !selected && !clip;
    custom.hidden = !!select.value;
    select.disabled = busy || select.options.length < 2;
    custom.disabled = enabled.disabled = busy;
    row.classList.toggle("included", enabled.checked);
    if (clip && audio.src !== clip.url) audio.src = clip.url;
    if (!clip && audio.hasAttribute("src")) {
      audio.removeAttribute("src");
      audio.load();
    }
    audio.hidden = !clip;
    hint.hidden = !!clip;
    hint.textContent = price() == null ? "Token billing" : dollars(price()!);
    info.textContent = clip ? clip.time + " ms · " + clip.cost : "";
    if (ipa.value.trim())
      info.textContent += (clip ? " · " : "") + (model.ipa ? "IPA" : "Original");
  }
  pick.onclick = () => {
    if (identity() === localStorage.getItem(preference())) localStorage.removeItem(preference());
    else localStorage.setItem(preference(), identity());
    update();
  };
  enabled.onchange =
    select.onchange =
    custom.oninput =
      () => {
        stop();
        status.textContent = "";
        update();
      };
  audio.onplay = () => {
    for (const other of rows) if (other.audio !== audio) other.audio.pause();
    audio.playbackRate = slow.checked ? 0.75 : 1;
  };
  audio.onended = () => {
    if (play.textContent === "Stop") next();
  };
  audio.onerror = () => {
    stop();
    info.textContent = "Audio could not be decoded";
  };
  if (base && model.provider !== "Local" && !list.querySelector("h3")) {
    const title = document.createElement("h3");
    title.textContent = "Paid models · Comparison only";
    const note = document.createElement("p");
    note.textContent =
      "Generating sends your phrase to the selected providers and may incur charges.";
    list.append(title, note);
  }
  list.append(row);
  return { audio, model, enabled, key, refresh, price, request, hint, voice };
}

function update() {
  let total = 0,
    tokens = false;
  const selected = rows.filter((r) => r.enabled.checked);
  const pending = selected.filter((r) => !clips.has(r.key()));
  for (const row of pending) {
    if (row.price() == null) tokens = true;
    total += row.price() ?? 0;
  }
  get("length").textContent = phrase.value.length + " / 300";
  get("mode").textContent = ipa.value.trim() ? "· IPA override" : "";
  get("estimate").textContent =
    pending.length && (total || tokens)
      ? "Est. " +
        (tokens && !total ? "token billing" : dollars(total) + (tokens ? " + tokens" : ""))
      : "";
  generate.disabled =
    busy || !pending.length || !/\p{L}/u.test(text()) || pending.some((r) => !r.voice());
  generate.textContent = busy
    ? "Working…"
    : pending.length
      ? "Generate " + pending.length + (pending.length === 1 ? " clip" : " clips")
      : "Generate selected";
  play.disabled = busy || !selected.some((r) => clips.has(r.key()));
  get<HTMLFieldSetElement>("settings").disabled = language.disabled = busy;
  for (const row of rows) row.refresh();
}

function setPhrase(value: string) {
  stop();
  phrase.value = value;
  ipa.value = "";
  status.textContent = "";
  update();
}

function showModels() {
  stop();
  list.replaceChildren();
  rows = models
    .filter((m) => !m.missing && (!m.language || m.language === current()))
    .map(createRow);
  setPhrase(languages[current()].greeting);
}

generate.onclick = async () => {
  stop();
  busy = true;
  update();
  const errors = [];
  for (const row of rows) {
    if (!row.enabled.checked || clips.has(row.key())) continue;
    const label = row.model.name;
    status.textContent = "Generating " + label + "…";
    row.hint.textContent = "Generating…";
    const start = performance.now();
    try {
      const response = await post("/render", row.request());
      const blob = await response.blob();
      const cost = response.headers.get("X-USD");
      clips.set(row.key(), {
        url: URL.createObjectURL(blob),
        time: Math.round(performance.now() - start),
        cost: cost === null ? "Cost unknown" : dollars(Number(cost)),
      });
    } catch (error) {
      errors.push(label + " — " + (error instanceof Error ? error.message : "Request failed"));
    }
    row.refresh();
  }
  busy = false;
  status.textContent = errors.join(" · ") || "Ready. Replays are free.";
  update();
};
play.onclick = () => {
  if (play.textContent === "Stop") return stop();
  stop();
  queue = rows.filter((r) => r.enabled.checked && clips.has(r.key())).map((r) => r.audio);
  play.textContent = "Stop";
  next();
};
slow.onchange = () => {
  for (const r of rows) r.audio.playbackRate = slow.checked ? 0.75 : 1;
};
phrase.oninput = () => {
  stop();
  ipa.value = "";
  status.textContent = "";
  update();
};
ipa.oninput = () => {
  stop();
  update();
};
get("greeting").onclick = () => setPhrase(languages[current()].greeting);
get("example").onclick = () => setPhrase(languages[current()].passage.split(" — ")[1]!);
get("suggest").onclick = async () => {
  stop();
  busy = true;
  update();
  try {
    ipa.value = await (await post("/ipa", { language: current(), text: text() })).text();
    status.textContent =
      "Approximate eSpeak transcription. Edit the IPA to test another pronunciation.";
  } catch {
    status.textContent = "Enter a short phrase to transcribe.";
  }
  busy = false;
  update();
};
language.onchange = showModels;
for (const group of [collections.Fictional, collections.Natural]) {
  for (const [id, { name }] of Object.entries(group))
    language.add(new Option(id === "quenya" ? "Elvish · Quenya" : name, id));
}
if (base) setupVoices(language, stop);
else if (matchMedia("(prefers-color-scheme: dark)").matches)
  document.documentElement.dataset.theme = "dark";
async function start() {
  models = await (await fetch(base + "/models")).json();
  if (base && models.some((model) => model.provider !== "Local")) {
    const compare = get<HTMLDetailsElement>("compare");
    compare.open = true;
    compare.querySelector("summary")!.textContent = "Compare free and paid models";
  }
  const missing = base ? [] : models.filter((m) => m.missing);
  get("setup").hidden = !missing.length;
  for (const key of new Set(missing.map((m) => m.missing))) {
    const p = document.createElement("p");
    p.textContent =
      key +
      " · " +
      [...new Set(missing.filter((m) => m.missing === key).map((m) => m.name))].join(", ");
    get("missing").append(p);
  }
  showModels();
  if (models.some((m) => m.provider === "ElevenLabs" && !m.missing)) {
    const button = document.createElement("button");
    button.textContent = "Load my ElevenLabs voices";
    get("settings").append(button);
    button.onclick = async () => {
      try {
        const voices: { id: string; name: string }[] = await (await post("/voices", {})).json();
        for (const { id, name } of voices) voiceNames.set(id, name);
        for (const model of models.filter((m) => m.provider === "ElevenLabs")) {
          for (const { id } of voices) if (!model.voices.includes(id)) model.voices.push(id);
        }
        for (const select of list.querySelectorAll<HTMLSelectElement>(
          'select[aria-label*="ElevenLabs"]',
        )) {
          for (const { id, name } of voices)
            if (![...select.options].some((o) => o.value === id)) select.add(new Option(name, id));
        }
        button.remove();
      } catch {
        status.textContent = "Check Voices read permission or use a custom voice ID.";
      }
    };
  }
}
let started = false;
function loadModels() {
  if (started) return;
  started = true;
  start().catch(() => {
    started = false;
    status.textContent = "Could not load voice settings. Refresh the page.";
  });
}

if (base) {
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
  const compare = get<HTMLDetailsElement>("compare");
  if (document.documentElement.dataset.access === "owner" || compare.open) {
    loadModels();
  } else {
    compare.addEventListener("toggle", () => {
      if (compare.open) loadModels();
    });
  }
} else {
  loadModels();
}
