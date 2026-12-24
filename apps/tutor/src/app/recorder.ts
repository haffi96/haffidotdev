import { encodeNote, sampleRate } from "../voice-note";

export type Recording = { id: string; audio: Blob; spoken: string };

export type RecorderView = {
  canvas: HTMLCanvasElement;
  spoken: () => string;
  state: (state: "Starting…" | "Listening" | "Ready" | "Preparing…") => void;
  time: (label: string) => void;
};

function waveform(
  audio: AudioContext,
  stream: MediaStream,
  { canvas, time }: RecorderView,
) {
  const analyser = audio.createAnalyser();
  audio.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  const pen = canvas.getContext("2d")!;
  const start = performance.now();
  let frame = 0;
  let last = 0;
  let lastSeconds = -1;
  let width = canvas.clientWidth;
  let height = canvas.clientHeight;
  let color = getComputedStyle(canvas).color;
  let capacity = Math.max(1, Math.ceil(width / 5));
  let ring = new Float32Array(capacity);
  let head = 0;
  let filled = 0;

  function syncSize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    color = getComputedStyle(canvas).color;
    const nextCap = Math.max(1, Math.ceil(width / 5));
    if (nextCap !== capacity) {
      const next = new Float32Array(nextCap);
      const keep = Math.min(filled, nextCap);
      for (let i = 0; i < keep; i++) {
        next[keep - 1 - i] = ring[(head - 1 - i + capacity) % capacity]!;
      }
      ring = next;
      capacity = nextCap;
      head = keep % capacity;
      filled = keep;
    }
    const w = Math.round(width * devicePixelRatio);
    const h = Math.round(height * devicePixelRatio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  const resize = new ResizeObserver(syncSize);
  resize.observe(canvas);
  syncSize();

  function draw(now: number) {
    frame = requestAnimationFrame(draw);
    if (now - last < 45) return;
    last = now;
    const seconds = Math.max(0, Math.floor((now - start) / 1000));
    if (seconds !== lastSeconds) {
      lastSeconds = seconds;
      time(Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0"));
    }
    if (!width || !height) return;
    pen.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    pen.clearRect(0, 0, width, height);
    analyser.getByteTimeDomainData(samples);
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const delta = Math.abs(samples[i]! - 128);
      if (delta > peak) peak = delta;
    }
    ring[head] = Math.min(height - 4, 3 + peak * 0.65);
    head = (head + 1) % capacity;
    if (filled < capacity) filled++;
    pen.fillStyle = color;
    const bars = Math.floor(width / 5);
    for (let i = 0; i < bars; i++) {
      const hasSample = i < filled;
      const bar = hasSample ? ring[(head - 1 - i + capacity) % capacity]! : 3;
      pen.globalAlpha = hasSample ? 1 : 0.23;
      pen.fillRect(width - 3 - i * 5, (height - bar) / 2, 2.6, bar);
    }
  }
  frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
  };
}

// Call from a tap so the browser allows audio. Returns the send and cancel actions.
export function record(
  view: RecorderView,
  done: (message?: Recording, error?: string) => void,
  seconds = 90,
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
  view.state("Starting…");
  function send() {
    if (sending || signal.aborted || !recorder) return;
    sending = true;
    view.state("Preparing…");
    stop();
    if (clip) void prepare(clip);
  }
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
    done(message, error);
  }
  async function prepare(body: Blob) {
    try {
      const decoder = new OfflineAudioContext(1, 1, sampleRate);
      const decoded = await decoder.decodeAudioData(await body.arrayBuffer());
      // A delayed timer in a background tab must not extend the upload.
      const wav = encodeNote(decoded.getChannelData(0).subarray(0, seconds * sampleRate));
      finish({
        id: crypto.randomUUID(),
        audio: new Blob([wav], { type: "audio/wav" }),
        spoken: view.spoken(),
      });
    } catch {
      finish(undefined, "Couldn’t read the recording. Try recording again.");
    }
  }
  async function start() {
    try {
      audio = new AudioContext();
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
      if (signal.aborted) return stop();
      stopWave = waveform(audio, stream, view);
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
        else view.state("Ready");
      };
      recorder.start();
      view.state("Listening");
      // At the upload limit, pause for an explicit send or cancel.
      timeout = window.setTimeout(stop, seconds * 1000);
    } catch {
      finish(undefined, "Microphone unavailable. Check your browser permissions.");
    }
  }
  void start();
  return { cancel, send };
}
