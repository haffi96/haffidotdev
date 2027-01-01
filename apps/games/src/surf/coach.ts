/** Teaches surfing one thing at a time, and moves on once the player has done it. */
import type { Move } from "./moves.ts";
import type { Controls, Surfer } from "./surfer.ts";

export const LESSONS = ["climb", "drop", "barrel", "jump", "spin"] as const;
export type Lesson = (typeof LESSONS)[number];
/** What to tell the player now. `flying` is for the moment when the jump has worked and it is time to let go. */
export type Cue = { lesson: Lesson; at: "try" | "flying" | "done" } | { lesson: "over" };

/** Seconds of praise before the next lesson. */
const PAUSE = 1.6;

export class Coach {
  #index = 0;
  #held = 0;
  #done = 0;
  #last = "";

  /** Call once a step with what the player holds and the moves that were just named. Returns a cue when it changes. */
  watch(surfer: Surfer, controls: Controls, moves: Move[], dt: number): Cue | undefined {
    const lesson = LESSONS[this.#index];
    if (!lesson) return this.#tell({ lesson: "over" });
    if (this.#done > 0) {
      this.#done -= dt;
      if (this.#done <= 0) {
        this.#index++;
        this.#held = 0;
      }
      return this.#tell({ lesson, at: "done" });
    }
    if (surfer.board.manned && this.#learned(lesson, surfer, controls, moves, dt)) {
      this.#done = PAUSE;
      return this.#tell({ lesson, at: "done" });
    }
    const flying = (lesson === "jump" || lesson === "spin") && surfer.sent;
    return this.#tell({ lesson, at: flying ? "flying" : "try" });
  }

  #learned(lesson: Lesson, surfer: Surfer, { steer }: Controls, moves: Move[], dt: number) {
    const hold = (on: boolean, seconds: number) => (this.#held += on ? dt : 0) > seconds;
    switch (lesson) {
      case "climb": return hold(steer > 0.3 && !surfer.board.airborne, 0.7);
      case "drop": return hold(steer < -0.3 && !surfer.board.airborne, 0.6);
      case "barrel": return hold(surfer.covered, 1.2);
      case "jump": return moves.some((m) => m.type === "air");
      case "spin": return moves.some((m) => m.type === "air" && (m.halves !== 0 || m.flips !== 0));
    }
  }

  #tell(cue: Cue) {
    const text = JSON.stringify(cue);
    if (text === this.#last) return undefined;
    this.#last = text;
    return cue;
  }
}
