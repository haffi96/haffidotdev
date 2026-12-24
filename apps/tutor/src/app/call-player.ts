import { WebSocketVoiceTransport } from "agents/voice/client";
import { pauseMs, unpackClip, type CallCaption } from "../call-clip";

type Clip = { caption: CallCaption; buffer: AudioBuffer };

// VoiceClient handles microphone capture and signaling. Take only the
// captioned binary replies off the transport for paced playback.
export class CallTransport extends WebSocketVoiceTransport {
  onclip!: (packet: Blob | ArrayBuffer) => void;
  oninterrupt!: () => void;

  override connect() {
    const receive = this.onmessage;
    this.onmessage = (data) => {
      if (typeof data !== "string") return this.onclip(data);
      if (data.includes("playback_interrupt") && JSON.parse(data).type === "playback_interrupt")
        this.oninterrupt();
      receive?.(data);
    };
    super.connect();
  }
}

export function callPlayer(show: (caption: CallCaption) => void, update: () => void, error: () => void) {
  const context = new AudioContext();
  void context.resume().catch(error);
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  analyser.connect(context.destination);
  const samples = new Uint8Array(analyser.fftSize);
  let queue: Promise<void> = Promise.resolve();
  let pending = 0;
  let turn = new AbortController();
  let example: Clip | undefined;
  let last: { caption: CallCaption; end: number } | undefined;

  function stop() {
    turn.abort();
    turn = new AbortController();
    queue = Promise.resolve();
    pending = 0;
    last = example = undefined;
    update();
  }

  async function play({ buffer, caption }: Clip, signal: AbortSignal) {
    if (signal.aborted) return;
    if (last) {
      const ms = pauseMs(last.caption, caption) - (performance.now() - last.end);
      if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
    }
    if (signal.aborted) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(analyser);
    const cancel = () => source.stop();
    signal.addEventListener("abort", cancel, { once: true });
    if (caption.example) example = { buffer, caption };
    show(caption);
    await new Promise<void>((resolve) => {
      source.onended = () => resolve();
      source.start();
    });
    signal.removeEventListener("abort", cancel);
    source.disconnect();
    if (!signal.aborted) last = { caption, end: performance.now() };
  }

  function enqueue(input: Clip | Blob | ArrayBuffer) {
    const { signal } = turn;
    pending++;
    update();
    // Decode incoming clips immediately while the current clip plays so the
    // next clip starts with zero decode delay.
    const prepared: Promise<Clip> =
      "caption" in input
        ? Promise.resolve(input)
        : (input instanceof Blob ? input.arrayBuffer() : Promise.resolve(input)).then(async (raw) => {
            const { caption, audio } = unpackClip(raw);
            const buffer = await context.decodeAudioData(audio);
            return { caption, buffer };
          });
    prepared.catch(() => {});
    queue = queue
      .then(async () => {
        if (signal.aborted) return;
        await play(await prepared, signal);
      })
      .catch(() => {
        if (!signal.aborted) error();
      })
      .finally(() => {
        if (signal.aborted) return;
        pending--;
        update();
      });
  }

  return {
    // Loudness of the voice right now, from 0 to 1
    level() {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const value of samples) sum += (value - 128) ** 2;
      return Math.min(1, (Math.sqrt(sum / samples.length) / 128) * 5);
    },
    enqueue,
    stop,
    get playing() {
      return pending > 0;
    },
    get example() {
      return example?.caption;
    },
    replay() {
      if (example && !pending) {
        last = undefined;
        enqueue(example);
      }
    },
    close() {
      stop();
      void context.close();
    },
  };
}
