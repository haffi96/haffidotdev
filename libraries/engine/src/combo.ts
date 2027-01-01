/** A chain of moves played against simulation time. Each new kind raises
 * the multiplier on the whole chain. Repeats earn half and leave the clock
 * running, so holding the same move cannot keep a chain open forever. */
export class Combo {
  readonly #window: number;
  readonly #limit: number;
  readonly #kinds = new Set<string>();
  #base = 0;
  #remaining = 0;
  #total = 0;
  #count = 0;

  constructor(seconds: number, maxMultiplier: number) {
    this.#window = seconds;
    this.#limit = maxMultiplier;
  }

  get total() { return this.#total; }
  get count() { return this.#count; }
  get multiplier() { return Math.min(this.#limit, this.#kinds.size); }
  get pending() { return this.#base * this.multiplier; }
  /** Fraction of the window left, from 1 to 0. */
  get remaining() { return this.#remaining / this.#window; }

  add(kind: string, points: number) {
    if (points <= 0) return;
    const fresh = !this.#kinds.has(kind);
    if (fresh) {
      this.#kinds.add(kind);
      this.#remaining = this.#window;
    }
    this.#count++;
    this.#base += Math.round(points * (fresh ? 1 : 0.5));
  }

  /** Automatically bank a completed chain, returning the points won. */
  advance(dt: number) {
    if (!this.#count) return 0;
    this.#remaining -= dt;
    if (this.#remaining > 1e-9) return 0;
    return this.bank();
  }

  bank() {
    const points = this.pending;
    this.#total += points;
    this.drop();
    return points;
  }

  /** Discard the active chain, leaving all previous winnings intact. */
  drop() {
    this.#kinds.clear();
    this.#count = this.#base = this.#remaining = 0;
  }
}
