import { collectionOf, languages, type Language } from "./languages";
import { encodeNote, sampleRate } from "./voice-note";

export type Recording = { id: string; audio: Blob; spoken: string };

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

export async function record(language: Language, done: (message?: Recording, error?: string) => void) {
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
  function showState(label: string) {
    state.textContent = label;
    state.classList.toggle("sr-only", label === "Listening");
    canvas.hidden = label !== "Listening";
  }
  showState("Starting…");
  choice.replaceChildren();
  if (collectionOf(language) === "Natural") choice.add(new Option("Auto", "auto"));
  choice.add(new Option("English", "en"));
  if (language === "latin" || language === "farsi")
    choice.add(new Option(languages[language].name, language === "latin" ? "la" : "fa"));
  choice.disabled = false;
  byId("cancel").onclick = cancel;
  send.disabled = true;
  send.onclick = () => {
    if (sending || signal.aborted) return;
    sending = true;
    send.disabled = choice.disabled = true;
    showState("Preparing…");
    stop();
    if (clip) void prepare(clip);
  };
  function stop() {
    clearTimeout(timeout);
    stopWave?.();
    if (recorder?.state === "recording") recorder.stop();
    stream?.getTracks().forEach((track) => track.stop());
    if (audio && audio.state !== "closed") void audio.close();
  }
  function finish(message?: Recording, error?: string) {
    if (signal.aborted) return;
    attempt.abort();
    stop();
    byId("recording").hidden = true;
    byId("typing").hidden = false;
    send.onclick = byId("cancel").onclick = null;
    done(message, error);
  }
  async function prepare(body: Blob) {
    try {
      const decoder = new OfflineAudioContext(1, 1, sampleRate);
      const decoded = await decoder.decodeAudioData(await body.arrayBuffer());
      const wav = encodeNote(decoded.getChannelData(0));
      finish({
        id: crypto.randomUUID(),
        audio: new Blob([wav], { type: "audio/wav" }),
        spoken: choice.value,
      });
    } catch {
      finish(undefined, "Couldn’t read the recording. Try recording again.");
    }
  }
  try {
    audio = new AudioContext();
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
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
      if (sending) void prepare(clip);
      else showState("Ready");
    };
    recorder.start();
    showState("Listening");
    send.disabled = false;
    // At the upload limit, pause for an explicit send or cancel.
    timeout = window.setTimeout(stop, 90000);
  } catch {
    finish(undefined, "Microphone unavailable. Check your browser permissions.");
  }
}
