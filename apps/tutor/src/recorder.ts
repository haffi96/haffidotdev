import { languages, type Language } from "./languages";
import { stop } from "./playback";

const dialog = document.querySelector("dialog")!;
const record = dialog.querySelector<HTMLButtonElement>("#record")!;
const insert = dialog.querySelector<HTMLButtonElement>("#insert")!;
const player = dialog.querySelector("audio")!;
const notice = dialog.querySelector("p")!;
const choice = dialog.querySelector("select")!;
const draft = document.querySelector("textarea")!;

let recorder: MediaRecorder | undefined;
let clip: Blob | undefined;
let timeout: number;
let request: AbortController | undefined;

export function openRecorder(language: Language) {
  stop();
  choice.replaceChildren(new Option("English", "en"));
  if (language !== "norse") {
    choice.add(new Option(languages[language].name, language === "farsi" ? "fa" : "la"));
    choice.selectedIndex = 1;
  }
  choice.disabled = language === "norse";
  notice.textContent =
    language === "norse"
      ? "Record and replay Old Norse locally. Transcription is available for English questions only."
      : "Record up to 30 seconds. Check the transcript before sending, especially for Latin.";
  dialog.showModal();
}

function discard() {
  player.pause();
  if (clip) URL.revokeObjectURL(player.src);
  player.removeAttribute("src");
  player.hidden = true;
  clip = undefined;
  insert.disabled = true;
}

function finish() {
  clearTimeout(timeout);
  if (recorder?.state === "recording") recorder.stop();
  recorder?.stream.getTracks().forEach((track) => track.stop());
  record.textContent = "Record";
}

function close() {
  request?.abort();
  request = undefined;
  finish();
  recorder = undefined;
  record.disabled = false;
  discard();
}

dialog.onclose = close;
window.addEventListener("pagehide", () => dialog.close());
dialog.querySelector("button")!.onclick = () => dialog.close();

record.onclick = async () => {
  if (recorder?.state === "recording") {
    finish();
    return;
  }
  discard();
  record.disabled = true;
  const attempt = (request = new AbortController());
  let stream: MediaStream | undefined;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (attempt.signal.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const capture = (recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64000 }));
    const chunks: Blob[] = [];
    capture.ondataavailable = (event) => chunks.push(event.data);
    capture.onstop = () => {
      if (capture !== recorder || !dialog.open) return;
      finish();
      clip = new Blob(chunks, { type: capture.mimeType });
      if (!clip.size) {
        notice.textContent = "No recording received. Please try again.";
        return;
      }
      player.src = URL.createObjectURL(clip);
      player.hidden = false;
      insert.disabled = false;
      record.textContent = "Record again";
    };
    capture.start();
    record.textContent = "Stop recording";
    timeout = window.setTimeout(finish, 30000);
  } catch {
    stream?.getTracks().forEach((track) => track.stop());
    if (!attempt.signal.aborted)
      notice.textContent = "Microphone unavailable. Check your browser permissions.";
  } finally {
    if (!attempt.signal.aborted) record.disabled = false;
  }
};

insert.onclick = async () => {
  if (!clip) return;
  const attempt = (request = new AbortController());
  insert.disabled = record.disabled = true;
  player.pause();
  notice.textContent = "Transcribing…";
  try {
    const response = await fetch("/transcribe/" + choice.value, {
      method: "POST",
      body: clip,
      signal: attempt.signal,
    });
    if (response.status === 429 && !attempt.signal.aborted) {
      notice.textContent = "Voice limit reached. Try again in a minute.";
      return;
    }
    const text = (await response.text()).trim();
    if (!response.ok || !text || attempt.signal.aborted) throw new Error();
    const combined = [draft.value, text].filter(Boolean).join(" ");
    if (combined.length > draft.maxLength) {
      notice.textContent = "The draft is too long. Try a shorter recording.";
      return;
    }
    draft.value = combined;
    dialog.close();
    draft.focus();
  } catch {
    if (!attempt.signal.aborted)
      notice.textContent = "No transcript received. Try again or type your reply.";
  } finally {
    if (!attempt.signal.aborted) insert.disabled = record.disabled = false;
  }
};
