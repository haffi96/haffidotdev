// Reserve the warm primary first. A second container only starts when speech overlaps.
type Slot = "primary" | "overflow";
type Waiter = (slot?: Slot) => void;

export class SpeechPool {
  private available = new Set<Slot>(["primary", "overflow"]);
  private queue = new Set<Waiter>();

  private readonly maxWaiting: number;
  private readonly waitMs: number;
  constructor(maxWaiting = 8, waitMs = 15_000) {
    this.maxWaiting = maxWaiting;
    this.waitMs = waitMs;
  }

  private acquire(signal: AbortSignal): Promise<Slot | undefined> {
    if (signal.aborted) return Promise.resolve(undefined);
    for (const slot of ["primary", "overflow"] as const) {
      if (this.available.delete(slot)) return Promise.resolve(slot);
    }
    if (this.queue.size >= this.maxWaiting) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      const finish: Waiter = (slot) => {
        this.queue.delete(finish);
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        resolve(slot);
      };
      const cancel = () => finish();
      const timer = setTimeout(cancel, this.waitMs);
      signal.addEventListener("abort", cancel, { once: true });
      this.queue.add(finish);
    });
  }

  async run<T>(signal: AbortSignal, job: (slot: Slot) => Promise<T>): Promise<T | undefined> {
    const slot = await this.acquire(signal);
    if (!slot) return;
    try {
      if (!signal.aborted) return await job(slot);
    } finally {
      const next = this.queue.values().next().value;
      if (next) next(slot);
      else this.available.add(slot);
    }
  }
}
