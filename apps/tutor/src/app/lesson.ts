import { createSignal, flush } from "solid-js";
import { isLanguage, languages, lessonId, type Language, type Message } from "../languages";
import { hasVoiceReply, noteDuration } from "../voice-note";
import { loadCalls } from "./call";
import { hasLesson, latestLesson, refresh, upsertLesson } from "./history";
import { examplePace, selectedExample, setPlaybackLanguage, speaker, stop } from "./playback";
import type { Recording } from "./recorder";
import { forgetRecordings, saveRecording } from "./recordings";
import { openMenu, setStatus, view } from "./view";

// A message keeps the lesson it belongs to, so its audio survives a language switch.
export type ShownMessage = Message & {
  language: Language;
  session: string;
  pending?: Blob;
  streaming?: boolean;
};

const touchInput = matchMedia("(pointer: coarse)");
const [saved = "", savedId = ""] = location.hash.slice(1).split("/");
const [lesson, setLesson] = createSignal({
  language: (isLanguage(saved) ? saved : "norse") as Language,
  session: "",
});
const [draft, setDraft] = createSignal("");
const [messages, setMessages] = createSignal<ShownMessage[]>([]);
const [streamingText, setStreamingText] = createSignal("");
const [locked, setLocked] = createSignal(false);
const [recording, setRecording] = createSignal(false);
export { draft, lesson, locked, messages, recording, setDraft, streamingText };
export const language = () => lesson().language;
export const subject = () => languages[lesson().language];

// Signals update after the current task. These guards must take effect immediately.
let busy = false;
let userTouched = false;
const drafts = new Map<string, string>();
const active = new Map<Language, string>();

export function markInteracted() {
  userTouched = true;
}

function lock(on: boolean) {
  busy = on;
  setLocked(on);
}

// Reuse existing ShownMessage objects so Solid's <For> never rebuilds prior articles.
function show(history: Message[], target = lesson()) {
  stop();
  const { language, session } = target;
  const shown = messages();
  setMessages(
    history.map((message, i) => {
      const old = shown[i];
      const same =
        !old?.streaming &&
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

type StreamDone = { messages: Message[]; title: string; updated: number };

async function readStream(
  response: Response,
  onDelta: (delta: string) => void,
  onReset: () => void,
): Promise<StreamDone> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error();
  const decoder = new TextDecoder();
  let pending = "";
  let event = "";
  let done: StreamDone | undefined;
  try {
    while (true) {
      const { value, done: closed } = await reader.read();
      if (closed) break;
      const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
      pending = lines.pop()!;
      for (const raw of lines) {
        const line = raw.replace(/\r$/, "");
        if (!line) {
          event = "";
          continue;
        }
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) {
          const payload = JSON.parse(line.slice(5).trim());
          if (event === "delta" && typeof payload === "string") onDelta(payload);
          else if (event === "reset") onReset();
          else if (event === "done") done = payload as StreamDone;
          else if (event === "error") throw new Error(typeof payload === "string" ? payload : "");
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (!done || !Array.isArray(done.messages)) throw new Error();
  return done;
}

type LessonTarget = { language: Language; session: string };

export async function send(
  method: "GET" | "POST",
  body?: string,
  recording?: Recording,
  retry = false,
  target?: LessonTarget,
) {
  if (busy) return;
  stop();
  openMenu();
  lock(true);
  let updatedLocally = false;
  try {
    updatedLocally = await request(method, body, recording, retry, target ?? lesson());
  } finally {
    lock(false);
    if (method === "POST") {
      flush();
      if (!touchInput.matches) view.text.focus();
      if (!updatedLocally) void refresh();
    }
  }
}

async function request(
  method: "GET" | "POST",
  body: string | undefined,
  recording: Recording | undefined,
  retry: boolean,
  target: LessonTarget,
): Promise<boolean> {
  setStatus(recording ? "Lingua is listening…" : method === "POST" ? "Lingua is writing…" : "");
  const { language, session } = target;
  const before = messages();
  let sent: ShownMessage | undefined;
  let payload: string | FormData | undefined = body;
  if (recording || body) {
    sent = { role: "user", text: body ?? "", language, session };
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
  let failure: string | undefined;
  let history: Message[] | undefined;
  let streamedTurn: StreamDone | undefined;
  let streamText = "";
  let streamBubble: ShownMessage | undefined;
  const withUser = sent ? [...before, sent] : before;

  try {
    if (retry && recording) history = await savedReply(url, recording.id);
    if (!history) {
      const response = await fetch(url, {
        method,
        headers: method === "POST" ? { Accept: "text/event-stream" } : undefined,
        body: payload,
      });
      if (response.status === 429) failure = "Message limit reached. Try again in a minute.";
      if (response.status === 409) failure = "Lingua is still working on a reply. Try again shortly.";
      if (response.status === 400) failure = await response.text();
      if (!response.ok) throw new Error();
      if (response.headers.get("Content-Type")?.startsWith("text/event-stream")) {
        streamedTurn = await readStream(
          response,
          (delta) => {
            const atEnd =
              view.thread.scrollHeight - view.thread.scrollTop - view.thread.clientHeight < 48;
            if (!streamBubble) {
              setStatus("");
              streamBubble = { role: "assistant", text: "", language, session, streaming: true };
              setStreamingText(delta);
              setMessages([...withUser, streamBubble]);
            } else {
              setStreamingText(streamText + delta);
            }
            streamText += delta;
            if (atEnd) {
              flush();
              view.thread.scrollTop = view.thread.scrollHeight;
            }
          },
          () => {
            streamText = "";
            setStreamingText("");
          },
        );
      } else {
        const result: Message[] = await response.json();
        if (
          !Array.isArray(result) ||
          (recording && result.at(-1)?.role !== "assistant" && !hasVoiceReply(result, recording.id))
        )
          throw new Error();
        history = result;
      }
    }
  } catch {
    if (recording && !failure) {
      setStatus("Checking for a saved reply…");
      history = await savedReply(url, recording.id);
    }
  }

  if (streamedTurn) {
    const turnMessages = streamedTurn.messages;
    const userMsg = turnMessages.find((m) => m.role === "user");
    const assistantMsg = turnMessages.find((m) => m.role === "assistant");
    let saved = true;
    let finalUser = sent;
    if (recording) {
      const voiceMeta = userMsg?.voice ?? {
        id: recording.id,
        transcript: userMsg?.text ?? "",
        seconds: noteDuration(recording.audio.size),
      };
      saved = await saveRecording(session, voiceMeta.id, recording.audio);
      finalUser = {
        role: "user",
        text: userMsg?.voice ? userMsg.text : (body ?? ""),
        voice: voiceMeta,
        language,
        session,
        pending: recording.audio,
      };
    }
    const finalAssistant: ShownMessage | undefined = assistantMsg
      ? { ...assistantMsg, language, session }
      : streamText.trim()
        ? { role: "assistant", text: streamText.trim(), language, session }
        : undefined;
    const atEnd = view.thread.scrollHeight - view.thread.scrollTop - view.thread.clientHeight < 64;
    const nextList = [...before];
    if (finalUser) nextList.push(finalUser);
    if (finalAssistant) nextList.push(finalAssistant);
    setMessages(nextList);
    flush();
    if (atEnd) view.thread.scrollTop = view.thread.scrollHeight;
    upsertLesson({
      id: session,
      language,
      title: streamedTurn.title,
      updated: streamedTurn.updated,
    });
    setStatus(saved ? "" : "Recording available until you close or reload this tab.");
    return true;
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
    show(history, target);
    setStatus(saved ? "" : "Recording available until you close or reload this tab.");
    return false;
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
  return false;
}

export function select(
  next: Language,
  id = active.get(next) ?? latestLesson(next) ?? crypto.randomUUID(),
  shouldFetch?: boolean,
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
  setPlaybackLanguage(next);
  setDraft(drafts.get(id) ?? "");
  flush();
  show([], { language: next, session: id });
  const load = shouldFetch ?? (hasLesson(next, id) || id === savedId);
  if (load) void send("GET", undefined, undefined, false, { language: next, session: id });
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
  userTouched = true;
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
  userTouched = true;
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
  userTouched = true;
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

export function openFirstLesson() {
  const initialLanguage = language();
  const hasSavedSession = lessonId.test(savedId);
  const initialSession = hasSavedSession ? savedId : crypto.randomUUID();
  select(initialLanguage, initialSession, hasSavedSession);
  void refresh().then(() => {
    if (
      hasSavedSession ||
      userTouched ||
      busy ||
      lesson().session !== initialSession ||
      lesson().language !== initialLanguage ||
      messages().length > 0 ||
      draft()
    )
      return;
    const latest = latestLesson(initialLanguage);
    if (latest && latest !== initialSession) select(initialLanguage, latest, true);
  });
  // Safari has no requestIdleCallback.
  window.setTimeout(() => void loadCalls().catch(() => {}), 500);
}
