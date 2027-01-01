type Sample = { fps: number; cpu: number; gpu: number; scale: number; slowest: number };

/** Compare the opening minute with the most recent minute. Use elapsed time
 * rather than counting reports, and never charge a background tab for a gap. */
export class Benchmark {
  #first: (Sample & { seconds: number })[] = [];
  #recent: (Sample & { seconds: number })[] = [];
  #last?: number;
  #seconds = 0;
  #firstGoal?: number;

  constructor(start?: number) { this.#last = start; }

  /** Time to the first game-defined milestone, excluding suspended time. */
  goal(now: number) {
    const gap = now - (this.#last ?? now);
    this.#firstGoal ??= this.#seconds + (gap > 0 && gap <= 2000 ? gap / 1000 : 0);
  }

  pause() { this.#last = undefined; }

  sample(now: number, s: Sample) {
    const elapsed = now - (this.#last ?? now);
    this.#last = now;
    if (elapsed <= 0 || elapsed > 2000) return;
    this.#seconds += elapsed / 1000;
    const { fps, cpu, gpu, scale, slowest } = s;
    const entry = { seconds: this.#seconds, fps, cpu, gpu, scale, slowest };
    if (this.#seconds <= 60) this.#first.push(entry);
    this.#recent.push(entry);
    while (this.#recent[0]!.seconds <= this.#seconds - 60) this.#recent.shift();
  }

  report() {
    const summary = (samples: Sample[]) => {
      if (!samples.length) return;
      const mean = (key: keyof Sample) => samples.reduce((total, s) => total + s[key], 0) / samples.length;
      return { fps: mean("fps"), cpuMs: mean("cpu"), gpuMs: mean("gpu") || undefined,
        scale: mean("scale"), worstP95Ms: Math.max(...samples.map(s => s.slowest)) };
    };
    return { seconds: Math.floor(this.#seconds), sustained: this.#seconds >= 600, firstGoalSeconds: this.#firstGoal,
      openingMinute: summary(this.#first), latestMinute: summary(this.#recent) };
  }
}
