/** Interleaved numeric snapshots. Record transforms rather than re-simulating
 * controls, so another machine can reproduce a run even after physics changes. */
export type Take = { stride: number; frames: Float32Array; start: number; duration: number };

export class Recorder {
  readonly #stride: number;
  readonly #frames: Float32Array;
  readonly #period: number;
  #cursor = 0;
  #count = 0;
  #next = 0;

  constructor(values: number, seconds: number, hz: number) {
    this.#stride = values + 1; // first channel holds the actual sample time
    this.#period = 1 / hz;
    this.#frames = new Float32Array(this.#stride * (Math.ceil(seconds * hz) + 1));
  }

  clear() {
    this.#cursor = this.#count = this.#next = 0;
  }

  /** Call once per rendered frame. Never synthesize missing samples after a stall. */
  sample(time: number) {
    if (time + 1e-6 < this.#next) return;
    this.#next = (Math.floor((time + 1e-6) / this.#period) + 1) * this.#period;
    const at = this.#cursor;
    this.#frames[at] = time;
    this.#cursor = (at + this.#stride) % this.#frames.length;
    this.#count = Math.min(this.#frames.length, this.#count + this.#stride);
    return this.#frames.subarray(at + 1, at + this.#stride);
  }

  /** Only copy out a contiguous tape when a run is worth keeping. */
  finish(): Take | undefined {
    const stride = this.#stride;
    if (this.#count < 2 * stride) return;
    const frames = new Float32Array(this.#count);
    const tail = this.#count - this.#cursor;
    if (tail) frames.set(this.#frames.subarray(this.#cursor));
    frames.set(this.#frames.subarray(0, this.#cursor), tail);
    const start = frames[0]!;
    return { stride, frames, start, duration: frames[frames.length - stride]! - start };
  }
}

/** Read arbitrary times relative to the first retained sample. Output can
 * be reused. Rotation offsets identify groups of four quaternion channels. */
export const readTake = ({ frames, stride, start, duration }: Take, time: number, out: Float32Array, rotations: readonly number[] = []) => {
  let a = 0;
  let b = frames.length - stride;
  const t = start + Math.max(0, Math.min(duration, time));
  while (b - a > stride) {
    const middle = a + Math.floor((b - a) / (2 * stride)) * stride;
    if (frames[middle]! <= t) a = middle;
    else b = middle;
  }
  const mix = (t - frames[a]!) / (frames[b]! - frames[a]!);
  a++;
  b++;
  for (let i = 0; i < stride - 1; i++) out[i] = frames[a + i]! * (1 - mix) + frames[b + i]! * mix;
  for (const i of rotations) {
    // q and -q rotate to the same pose. Always blend along the short arc.
    let dot = 0;
    for (let k = i; k < i + 4; k++) dot += frames[a + k]! * frames[b + k]!;
    let norm = 0;
    for (let k = i; k < i + 4; k++) {
      if (dot < 0) out[k] = frames[a + k]! * (1 - mix) - frames[b + k]! * mix;
      norm += out[k]! ** 2;
    }
    const scale = 1 / Math.sqrt(norm || 1);
    for (let k = i; k < i + 4; k++) out[k] = out[k]! * scale;
  }
};
