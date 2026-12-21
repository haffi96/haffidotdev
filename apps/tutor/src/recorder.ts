import { languages, type Language } from "./languages";

const byId = (id: string) => document.getElementById(id)!;
const choice = document.querySelector<HTMLSelectElement>("#spoken")!;
const send = document.querySelector<HTMLButtonElement>("#send-voice")!;
const state = byId("record-state");
const canvas = document.querySelector<HTMLCanvasElement>("#wave")!;

function waveform(audio: AudioContext, stream: MediaStream) {
  const analyser = audio.createAnalyser();
  audio.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  const pen = canvas.getContext("2d")!;
  const start = performance.now();
  let frame = 0;
  let last = 0;
  const levels: number[] = [];
  function draw(now: number) {
    frame = requestAnimationFrame(draw);
    if (now - last < 45) return;
    last = now;
    const seconds = Math.max(0, Math.floor((now - start) / 1000));
    byId("duration").textContent =
      Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    const { clientWidth: width, clientHeight: height } = canvas;
    const w = Math.round(width * devicePixelRatio);
    const h = Math.round(height * devicePixelRatio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    pen.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    pen.clearRect(0, 0, width, height);
    analyser.getByteTimeDomainData(samples);
    let peak = 0;
    for (const value of samples) peak = Math.max(peak, Math.abs(value - 128));
    levels.unshift(Math.min(height - 4, 3 + peak * 0.65));
    levels.length = Math.min(levels.length, Math.ceil(width / 5));
    pen.fillStyle = getComputedStyle(canvas).color;
    for (let i = 0; i < width / 5; i++) {
      const bar = levels[i] ?? 3;
      pen.globalAlpha = levels[i] ? 1 : 0.23;
      pen.fillRect(width - 3 - i * 5, (height - bar) / 2, 2.6, bar);
    }
  }
  frame = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(frame);
}

export async function record(
  language: Language,
  draft: string,
  done: (message?: string, error?: string) => void,
) {
  const attempt = new AbortController();
  const { signal } = attempt;
  let audio: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let stopWave: (() => void) | undefined;
  let timeout: number;
  let clip: Blob | undefined;
  const chunks: Blob[] = [];
  let sending = false;
  const cancel = () => finish();
  window.addEventListener("pagehide", cancel, { signal });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") cancel();
    },
    { signal },
  );
  byId("typing").hidden = true;
  byId("recording").hidden = false;
  byId("duration").textContent = "";
  canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
  state.textContent = "Starting…";
  choice.replaceChildren(new Option("English", "en"));
  if (language !== "norse")
    choice.add(new Option(languages[language].name, language === "latin" ? "la" : "fa"));
  choice.disabled = false;
  byId("cancel").onclick = cancel;
  send.disabled = true;
  send.onclick = () => {
    if (sending || signal.aborted) return;
    sending = true;
    send.disabled = choice.disabled = true;
    state.textContent = "Transcribing…";
    stop();
    if (clip) void transcribe(clip);
  };
  function stop() {
    clearTimeout(timeout);
    stopWave?.();
    if (recorder?.state === "recording") recorder.stop();
    stream?.getTracks().forEach((track) => track.stop());
    if (audio && audio.state !== "closed") void audio.close();
  }
  function finish(message?: string, error?: string) {
    if (signal.aborted) return;
    attempt.abort();
    stop();
    byId("recording").hidden = true;
    byId("typing").hidden = false;
    send.onclick = byId("cancel").onclick = null;
    done(message, error);
  }
  async function transcribe(body: Blob) {
    try {
      const response = await fetch("/transcribe/" + choice.value, { method: "POST", body, signal });
      if (response.status === 429)
        return finish(undefined, "Voice limit reached. Try again in a minute.");
      const result = (await response.text()).trim();
      if (!response.ok || !result) throw new Error();
      const message = [draft.trim(), result].filter(Boolean).join(" ");
      if (message.length > 2000) return finish(undefined, "Message too long. Try a shorter recording.");
      finish(message);
    } catch {
      finish(undefined, "No transcript received. Try again or type your reply.");
    }
  }
  try {
    audio = new AudioContext();
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (signal.aborted) return stop();
    stopWave = waveform(audio, stream);
    recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64000 });
    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.onerror = () => finish(undefined, "Recording failed. Try again.");
    recorder.onstop = () => {
      if (signal.aborted) return;
      stop();
      clip = new Blob(chunks, { type: recorder!.mimeType });
      if (!clip.size || clip.size > 2000000)
        return finish(undefined, "Recording unavailable. Try a shorter message.");
      if (sending) void transcribe(clip);
      else state.textContent = "Ready";
    };
    recorder.start();
    state.textContent = "Listening";
    send.disabled = false;
    // At the upload limit, pause for an explicit send or cancel.
    timeout = window.setTimeout(stop, 90000);
  } catch {
    finish(undefined, "Microphone unavailable. Check your browser permissions.");
  }
}
