import { clamp } from "../math.ts";

/** Choose an internal rendering scale from a half-second window of frame
 * timings. Rebuilding attachments costs a frame, so require a run of
 * headroom before spending it. Protect frame rate faster than resolution. */
export class Resolution {
  #trend = 0;

  update(current: number, bounds: { minScale: number; maxScale: number }, elapsed: number, budget: number, gpu: boolean) {
    const { minScale, maxScale } = bounds;
    const load = elapsed / budget;
    if (!(load > 0) || !Number.isFinite(load)) return current;
    // A vsynced frame can't be faster than refresh even with spare time.
    // GPU timestamps measure actual work, so reserve time for compositing.
    const late = load > (gpu ? 1.03 : 1.2);
    const early = load < (gpu ? 0.77 : 1.08);
    if (late) this.#trend = Math.min(0, this.#trend) - 1;
    else if (early) this.#trend = Math.max(0, this.#trend) + 1;
    else this.#trend = 0;

    if (load < 1.55 && this.#trend > -2 && this.#trend < (gpu ? 3 : 6)) return current;
    this.#trend = 0;
    const factor = gpu ? clamp(Math.sqrt(0.9 / load), 0.85, 1.1) : late ? 0.88 : 1.08;
    return clamp(current * factor, minScale, maxScale);
  }
}
