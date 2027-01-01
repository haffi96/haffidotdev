/** Underdamped scalar follow for cameras and animation. Frequency in Hz, decay in inverse seconds.
 * Exact solution for a constant target over dt, including the zero-time redraws of paused games. */
export class Spring {
  value = 0;
  velocity = 0;
  readonly #w: number;
  readonly #decay: number;

  constructor(hz: number, decay: number) {
    this.#w = 2 * Math.PI * hz;
    this.#decay = decay;
  }

  reset(value = 0) {
    this.value = value;
    this.velocity = 0;
  }

  step(target: number, dt: number) {
    const w = this.#w;
    const d = this.#decay;
    const x = this.value - target;
    const v = this.velocity;
    const fade = Math.exp(-d * dt);
    const c = Math.cos(w * dt);
    const s = Math.sin(w * dt) / w;
    this.value = target + fade * (x * c + (v + d * x) * s);
    this.velocity = fade * (v * c - (v * d + x * (w * w + d * d)) * s);
    return this.value;
  }
}
