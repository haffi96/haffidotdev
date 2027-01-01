import { Combo } from "@haffi/engine/combo";
import { clamp } from "@haffi/engine/math";
import type { Move } from "./moves.ts";
import type { Controls, Surfer } from "./surfer.ts";

export type ScoreFrame = {
  total: number;
  pending: number;
  count: number;
  multiplier: number;
  remaining: number;
  /** Most recent settlement. Positive on a bank, negative on a wipeout. */
  change: number;
  full: boolean;
  link?: string;
};

export const EMPTY_SCORE: ScoreFrame = { total: 0, pending: 0, count: 0, multiplier: 0, remaining: 0, change: 0, full: false };

const MAX_COMBO = 5;
const releases = { Kickflip: 240, Heelflip: 275, "Double kickflip": 520, "360 Shove-it": 300, "Tre flip": 450 };

/** Reward the actual rotation, time, height and landing, even for a
 * compound trick. A completed air is one link, regardless of its parts. */
export const points = (move: Move) => {
  switch (move.type) {
    case "fall": return 0;
    case "turn": {
      const arc = Math.min(180, move.degrees);
      const drive = clamp(move.load - 1, 0, 3);
      return Math.round(arc * 0.8 + drive * 20 + (move.name === "Lip rebound" ? 80 : 0));
    }
    case "barrel": return Math.round(80 * Math.min(12, move.seconds));
    case "air": {
      const release = move.release ? releases[move.release] : move.kickflip ? releases.Kickflip : 0;
      const rotation = 100 * Math.abs(move.halves) + 300 * Math.abs(move.flips);
      const reach = move.style ? 160 : move.grab ? 80 : 0;
      const flight = 50 * move.seconds + 30 * Math.max(0, move.height);
      return Math.round((flight + rotation + release + reach) * (0.5 + 0.5 * move.quality));
    }
  }
};

/** One score per ride. The clock pauses in flight so a bad landing can
 * still break the chain. Send immediate results and a 10 Hz timer to the HUD. */
export class SurfScore {
  #combo = new Combo(4, MAX_COMBO);
  #last?: Move;
  #link?: string;
  #steering = 0;
  #full = false;
  #change = 0;
  #notice = 0;
  #next = 0;

  step(moves: readonly Move[], surfer: Pick<Surfer, "sent">, dt: number, controls: Controls): ScoreFrame | undefined {
    const combo = this.#combo;
    // A turn can finish after the player releases the stick. The smaller
    // steering corrections that hold an idle line earn no points.
    this.#steering = Math.abs(controls.steer) > 0.15 ? 1 : Math.max(0, this.#steering - dt);
    let changed = false;
    if (this.#notice > 0 && (this.#notice -= dt) <= 0) {
      this.#change = 0;
      this.#full = false;
      changed = true;
    }
    let change = 0;
    let full = false;
    if (moves.some((move) => move.type === "fall")) {
      change = -combo.pending;
      combo.drop();
      this.#link = undefined;
    } else {
      if (combo.count && !surfer.sent) {
        change = combo.advance(dt);
        if ((this.#next -= dt) <= 0) changed = true;
      }
      for (const move of moves) {
        if (move.type === "turn" && !this.#steering) continue;
        // One named transition per chain, paid only when the chain banks.
        if (!combo.count) this.#link = undefined;
        const link = combo.count && !this.#link ? transition(this.#last, move) : undefined;
        this.#link ??= link;
        this.#last = move;
        combo.add(move.name, points(move) + (link ? 100 : 0));
        changed = true;
        if (combo.multiplier === MAX_COMBO) {
          change += combo.bank();
          full = true;
        }
      }
    }
    if (change) {
      this.#change = change;
      this.#full = full;
      this.#notice = change > 0 ? 1.6 : 2.2;
      changed = true;
    }
    if (!changed) return;
    this.#next = 0.1;
    const { total, pending, count, multiplier, remaining } = combo;
    return { total, pending, count, multiplier, remaining, change: this.#change, full: this.#full, link: pending ? this.#link : undefined };
  }
}

function transition(last: Move | undefined, next: Move) {
  if (last?.type === "barrel" && next.type === "air") return "Barrel launch";
  if (last?.name === "Lip rebound" && next.type === "air") return "Springboard";
  if (last?.type === "air" && next.name === "Bottom turn") return "Touchdown";
}
