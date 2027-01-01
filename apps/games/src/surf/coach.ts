/** Teaches surfing one thing at a time, and moves on once the player has done it. */
import type { Move } from "./moves.ts";
import type { Controls, Surfer } from "./surfer.ts";

export const LESSONS = ["barrel", "climb", "drop", "jump", "spin"] as const;
export type Lesson = (typeof LESSONS)[number];
export type Cue =
  | { lesson: Lesson; at: "try" | "wipeout" | "done" }
  | { lesson: "barrel"; at: "wrongWay" | "slowing" | "inside" | "retry" }
  | { lesson: "jump" | "spin"; at: "flying" }
  | { lesson: "over" };

/** Seconds of praise before the next lesson. */
const PAUSE = 1.6;
export const BARREL_SECONDS = 1.2;

function barrelCue(surfer: Surfer, { steer, pace, press }: Controls): Cue {
  if (surfer.covered) return { lesson: "barrel", at: "inside" };
  if (pace > 0 || Math.abs(steer) > 0.3 || press) return { lesson: "barrel", at: "wrongWay" };
  if (pace < 0) return { lesson: "barrel", at: "slowing" };
  return { lesson: "barrel", at: surfer.barrel > 0 ? "retry" : "try" };
}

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
    if (!surfer.board.manned) {
      this.#held = 0;
      return this.#tell({ lesson, at: "wipeout" });
    }
    if (this.#learned(lesson, surfer, controls, moves, dt)) {
      this.#done = PAUSE;
      return this.#tell({ lesson, at: "done" });
    }
    if (lesson === "barrel") return this.#tell(barrelCue(surfer, controls));
    if ((lesson === "jump" || lesson === "spin") && surfer.sent) return this.#tell({ lesson, at: "flying" });
    return this.#tell({ lesson, at: "try" });
  }

  #learned(lesson: Lesson, surfer: Surfer, { steer }: Controls, moves: Move[], dt: number) {
    const hold = (on: boolean, seconds: number) => (this.#held += on ? dt : 0) > seconds;
    switch (lesson) {
      case "climb": return hold(steer > 0.3 && !surfer.board.airborne, 0.7);
      case "drop": return hold(steer < -0.3 && !surfer.board.airborne, 0.6);
      case "barrel":
        // Like a scored barrel, the time must come from one uninterrupted ride under the lip.
        this.#held = surfer.covered ? this.#held + dt : 0;
        return this.#held >= BARREL_SECONDS;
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
