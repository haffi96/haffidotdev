/** A run is remembered as what the player held and when. Riding it again gives the same run, whatever the screen draws. */
import { replayStore } from "@haffi/engine/replayStore";
import { RIDER_IDS, type RiderId } from "@haffi/engine/rider/cast";
import { HANDS_OFF, Snowboard, STEP, type SnowInput } from "./physics.ts";
import { STANCES } from "./stance.ts";

/** `keys` holds a row for every change: tick, steer, pace, jump. `ticks` is when the line was crossed. */
export type Run = { rider: RiderId; points: number; time: number; ticks: number; keys: number[] };
const ROW = 4, LIMIT = 600 / STEP;
/** Seconds that a replay goes on for after the line. */
const AFTER = 4;

export class Tape {
  readonly #keys: number[] = [];
  /** Call with the tick about to be ridden and what is held during it. */
  add(tick: number, { steer, pace, jump }: SnowInput) {
    const k = this.#keys, n = k.length - ROW;
    if (n >= 0 && k[n + 1] === steer && k[n + 2] === pace && k[n + 3] === Number(jump)) return;
    k.push(tick, steer, pace, Number(jump));
  }
  finish(rider: RiderId, board: Snowboard): Run | undefined {
    const s = board.frame();
    if (s.finished && s.time < LIMIT * STEP) return { rider, points: s.points, time: s.time, ticks: Math.round(s.time / STEP), keys: this.#keys };
  }
}

export class Playback {
  readonly run: Run;
  #board: Snowboard;
  #row = 0; #input = HANDS_OFF;
  constructor(run: Run) { this.run = run; this.#board = new Snowboard(STANCES[run.rider]); }
  get duration() { return this.run.time + AFTER; }
  /** The run `seconds` in. Going back means riding it again from the start, which takes a few milliseconds. */
  at(seconds: number) {
    const to = Math.min(seconds, this.duration), now = this.#board.frame().elapsed;
    if (to < now - 1e-6) { this.#board = new Snowboard(STANCES[this.run.rider]); this.#row = 0; this.#input = HANDS_OFF; return this.#ride(to); }
    return this.#ride(to - now);
  }
  #ride(dt: number) {
    const { keys } = this.run;
    this.#board.step(dt, () => {
      while (this.#row < keys.length && keys[this.#row]! <= this.#board.ticks) {
        this.#input = { steer: keys[this.#row + 1]!, pace: keys[this.#row + 2]!, jump: !!keys[this.#row + 3] };
        this.#row += ROW;
      }
      return this.#input;
    });
    return this.#board.frame();
  }
}

const whole = (run: Run) => RIDER_IDS.includes(run?.rider) && [run.points, run.time, run.ticks].every(Number.isFinite) && run.ticks > 0 && run.ticks <= LIMIT
  && Array.isArray(run.keys) && run.keys.length % ROW === 0 && run.keys.every(Number.isFinite);
/** Whether a tape still ends where it did. A browser whose maths has changed could ride it into a tree, so it has to prove itself. */
export const holds = (run: Run) => {
  if (!whole(run)) return false;
  const end = new Playback(run).at(Infinity);
  return end.finished && end.points === run.points && Math.abs(end.time - run.time) < STEP / 2;
};
// Raise the number whenever the mountain or the handling changes, or old tapes would steer into trees that have moved.
export const archive = replayStore<Run>("snow-v1", holds, (run, best) => run.points > best.points);
