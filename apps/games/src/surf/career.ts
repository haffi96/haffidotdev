import { emptyCareer, restore, update, type Career, type Goal, type Result } from "@haffi/engine/progress";
import type { GameEvent } from "../play/messages.ts";
import { BREAKS, type BreakName } from "./location.ts";

const key = "games.career.v1";
export const readCareer = () => {
  try { return restore(localStorage.getItem(key)); } catch { return emptyCareer(); }
};
export const saveCareer = (career: Career) => {
  try { localStorage.setItem(key, JSON.stringify(career)); } catch { /* Continue in memory. */ }
};

const goal = (id: string, title: string, objective: string, metric: string, target: number): Goal =>
  ({ id: "surf." + id, title, objective, metric: "surf." + metric, target });

export const challenges = {
  bay: [
    goal("paddle", "Read the swell", "Catch a wave from Paddle out", "bay.catches", 1),
    goal("shade", "In the shade", "Exit a barrel after 2 seconds inside", "bay.barrel", 2),
    goal("flight", "Clear the lip", "Land an air", "bay.airs", 1),
  ],
  point: [
    goal("set", "The set", "Catch three waves from Paddle out", "point.catches", 3),
    goal("link", "Double up", "Reach a ×2 combo", "point.combo", 2),
    goal("grab", "Hold tight", "Land an air with a grab", "point.grabs", 1),
  ],
  outer: [
    goal("deep", "Deep water", "Exit a barrel after 4 seconds inside", "outer.barrel", 4),
    goal("spin", "Full circle", "Land a 360° spin or more", "outer.spin", 360),
    goal("big", "High stakes", "Bank 1,500 points in one ride", "outer.score", 1500),
  ],
} satisfies Record<BreakName, Goal[]>;

export const achievements = [
  goal("explore", "Island tour", "Catch a wave at every break", "visited", 3),
  goal("flip", "Deck artist", "Land a board release", "releases", 1),
  goal("pro", "Chain reaction", "Reach a ×5 combo", "combo", 5),
];
export const goals = [...BREAKS.flatMap(b => challenges[b]), ...achievements];
export const completed = (career: Career, list: Goal[]) => list.filter(g => career.stars.includes(g.id)).length;

/** One ledger per session. Report score totals as high-water marks, never
 * as deltas. The HUD repeats the same bank for several frames. */
export class SurfLog {
  session = emptyCareer();
  #caught = 0;
  #total = 0;
  #spot: BreakName;
  constructor(spot: BreakName) { this.#spot = spot; }

  record(event: GameEvent, career: Career) {
    const prefix = "surf." + this.#spot + ".";
    const add: Record<string, number> = {};
    const best: Record<string, number> = {};
    const count = (name: string, n = 1) => { add["surf." + name] = add[prefix + name] = n; };
    const mark = (name: string, n: number) => { best["surf." + name] = best[prefix + name] = n; };
    switch (event.type) {
      case "ocean":
        if (event.frame.caught <= this.#caught) return;
        count("catches", event.frame.caught - this.#caught);
        this.#caught = event.frame.caught;
        break;
      case "move": {
        const move = event.move;
        if (move.type === "fall") count("falls");
        if (move.type === "turn") count("turns");
        if (move.type === "barrel") {
          count("exits");
          mark("barrel", move.seconds);
        }
        if (move.type === "air") {
          count("airs");
          if (move.grab) count("grabs");
          if (move.release) count("releases");
          mark("spin", 180 * Math.abs(move.halves));
          mark("flight", move.seconds);
        }
        break;
      }
      case "score": {
        const { total, multiplier, full } = event.score;
        if (total > this.#total) count("points", total - this.#total);
        this.#total = total;
        mark("score", total);
        mark("combo", full ? 5 : multiplier);
        break;
      }
      default: return;
    }
    const result: Result = { add, best };
    update(this.session, result, []);
    if (add["surf.catches"]) {
      best["surf.visited"] = BREAKS.filter(b => b === this.#spot || career.records["surf." + b + ".catches"]).length;
    }
    const { changed, earned } = update(career, result, goals);
    if (changed) saveCareer(career);
    return earned;
  }
}
