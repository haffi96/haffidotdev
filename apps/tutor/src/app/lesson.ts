import { createSignal, flush } from "solid-js";
import { collectionOf, isLanguage, languages, lessonId, type Language, type Message } from "../languages";
import { hasVoiceReply, noteDuration } from "../voice-note";
import { loadCalls } from "./call";
import { hasLesson, latestLesson, refresh } from "./history";
import { examplePace, selectedExample, setPlaybackLanguage, speaker, stop } from "./playback";
import type { Recording } from "./recorder";
import { forgetRecordings, saveRecording } from "./recordings";
import { openMenu, setStatus, view } from "./view";

// A message keeps the lesson it belongs to, so its audio survives a language switch.
export type ShownMessage = Message & { language: Language; session: string; pending?: Blob };

const touchInput = matchMedia("(pointer: coarse)");
const [saved = "", savedId = ""] = location.hash.slice(1).split("/");
const [lesson, setLesson] = createSignal({
  language: (isLanguage(saved) ? saved : "norse") as Language,
  session: "",
});
const [draft, setDraft] = createSignal("");
const [messages, setMessages] = createSignal<ShownMessage[]>([]);
const [locked, setLocked] = createSignal(true);
const [recording, setRecording] = createSignal(false);
const [lastUsed, setLastUsed] = createSignal<Record<string, Language>>({
  Natural: "norse",
  Fictional: "dothraki",
});
export { draft, lastUsed, lesson, locked, messages, recording, setDraft };
export const language = () => lesson().language;
export const subject = () => languages[lesson().language];

// Signals update after the current task. These guards must take effect immediately.
let busy = true;
const drafts = new Map<string, string>();
const active = new Map<Language, string>();

function lock(on: boolean) {
  busy = on;
  setLocked(on);
}

// The server returns the whole lesson after each turn. Reuse the messages already
// on screen so a new reply doesn't rebuild the ones above it.
function show(history: Message[]) {
  stop();
  const { language, session } = lesson();
  const shown = messages();
  setMessages(
    history.map((message, i) => {
      const old = shown[i];
      const same =
        old?.session === session &&
        old.role === message.role &&
        old.text === message.text &&
        old.voice?.id === message.voice?.id &&
        old.voice?.transcript === message.voice?.transcript;
      return same ? old : { ...message, language, session };
    }),
  );
  flush();
  view.thread.scrollTop = history.length ? view.thread.scrollHeight : 0;
}

async function savedReply(url: string, id: string) {
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(6000) });
    if (!response.ok) return;
    const history: Message[] = await response.json();
    if (hasVoiceReply(history, id)) return history;
  } catch {
    // The connection may still be down. The recording remains available for retry.
  }
}

export async function send(
  method: "GET" | "POST",
  body?: string,
  recording?: Recording,
  retry = false,
) {
  if (busy) return;
  stop();
  openMenu();
  lock(true);
  try {
    await request(method, body, recording, retry);
  } finally {
    lock(false);
    if (method === "POST") {
      flush();
      if (!touchInput.matches) view.text.focus();
      await refresh();
    }
  }
}

async function request(
  method: "GET" | "POST",
  body: string | undefined,
  recording: Recording | undefined,
  retry: boolean,
) {
  setStatus(recording ? "Lingua is listening…" : method === "POST" ? "Lingua is writing…" : "");
  const { language, session } = lesson();
  const before = messages();
  let payload: string | FormData | undefined = body;
  if (recording || body) {
    const sent: ShownMessage = { role: "user", text: body ?? "", language, session };
    if (recording) {
      payload = new FormData();
      payload.set("id", recording.id);
      payload.set("caption", body ?? "");
      payload.set("spoken", recording.spoken);
      payload.set("audio", recording.audio, "voice.wav");
      sent.voice = { id: recording.id, transcript: "", seconds: noteDuration(recording.audio.size) };
      sent.pending = recording.audio;
    }
    setMessages([...before, sent]);
    setDraft("");
    flush();
    view.thread.scrollTop = view.thread.scrollHeight;
    if (touchInput.matches) view.text.blur();
  }
  const url = "/lesson/" + language + "?session=" + session;
  let failure;
  let history: Message[] | undefined;
  try {
    if (retry && recording) history = await savedReply(url, recording.id);
    if (!history) {
      const response = await fetch(url, { method, body: payload });
      if (response.status === 429) failure = "Message limit reached. Try again in a minute.";
      if (response.status === 409) failure = "Lingua is still working on a reply. Try again shortly.";
      if (response.status === 400) failure = await response.text();
      if (!response.ok) throw new Error();
      const result: Message[] = await response.json();
      if (
        !Array.isArray(result) ||
        (recording && result.at(-1)?.role !== "assistant" && !hasVoiceReply(result, recording.id))
      )
        throw new Error();
      history = result;
    }
  } catch {
    if (recording && !failure) {
      setStatus("Checking for a saved reply…");
      history = await savedReply(url, recording.id);
    }
  }

  if (history) {
    let saved = true;
    if (recording) {
      // A reply can arrive without its voice metadata. Keep the reply and use
      // the original clip for playback instead of asking the learner to resend.
      const user =
        history.find((m) => m.voice?.id === recording.id) ??
        history
          .slice()
          .reverse()
          .find((m) => m.role === "user");
      if (user && !user.voice) {
        user.voice = {
          id: recording.id,
          transcript: user.text,
          seconds: noteDuration(recording.audio.size),
        };
        user.text = body ?? "";
      }
      saved = await saveRecording(session, user?.voice?.id ?? recording.id, recording.audio);
    }
    show(history);
    setStatus(saved ? "" : "Recording available until you close or reload this tab.");
    return;
  }
  stop();
  if (body || recording) {
    setMessages(before);
    setDraft(body ?? "");
  }
  setStatus(
    failure ||
      (recording
        ? "Couldn’t confirm delivery. Retry will check for a saved reply first."
        : method === "POST"
          ? "No reply received. Your message is ready to retry."
          : "Couldn’t load the lesson. Select the language to retry."),
    recording && (() => void send("POST", draft().trim(), recording, true)),
  );
}

export function select(
  next: Language,
  id = active.get(next) ?? latestLesson(next) ?? crypto.randomUUID(),
) {
  if (busy) return;
  stop();
  setStatus("");
  const { session } = lesson();
  if (session && draft()) drafts.set(session, draft());
  else drafts.delete(session);
  active.set(next, id);
  history.replaceState(null, "", "#" + next + "/" + id);
  openMenu();
  setLesson({ language: next, session: id });
  setLastUsed((last) => ({ ...last, [collectionOf(next)]: next }));
  setPlaybackLanguage(next);
  setDraft(drafts.get(id) ?? "");
  flush();
  show([]);
  if (hasLesson(next, id) || id === savedId) void send("GET");
}

export function forget(item: { id: string; language: Language }) {
  void forgetRecordings(item.id);
  drafts.delete(item.id);
  if (active.get(item.language) === item.id) active.delete(item.language);
  if (lesson().session === item.id) {
    setDraft("");
    flush();
    select(item.language, crypto.randomUUID());
  }
}

export function submit() {
  const text = draft().trim();
  if (text) void send("POST", text);
}

function voiceMode(on: boolean) {
  stop();
  openMenu();
  busy = on;
  setStatus("");
}

export function startRecording() {
  if (busy) return;
  voiceMode(true);
  setRecording(true);
}

export function finishRecording(message?: Recording, error?: string) {
  voiceMode(false);
  setRecording(false);
  flush();
  if (message) return void send("POST", draft().trim(), message);
  setStatus(error ?? "");
  view.mic.focus();
}

export async function callLingua() {
  if (busy) return;
  voiceMode(true);
  const calls = await loadCalls().catch(() => undefined);
  if (!calls) {
    voiceMode(false);
    return setStatus("Couldn’t load the call. Check your connection and try again.");
  }
  const { language, session } = lesson();
  calls.startCall(language, session, speaker(), selectedExample(language), examplePace(), async (notice) => {
    await refresh();
    voiceMode(false);
    await send("GET");
    if (notice) setStatus(notice);
    flush();
    view.call.focus();
  });
}

export async function openFirstLesson() {
  await refresh();
  lock(false);
  flush();
  select(language(), lessonId.test(savedId) ? savedId : undefined);
  // Safari has no requestIdleCallback.
  window.setTimeout(() => void loadCalls().catch(() => {}), 500);
}
