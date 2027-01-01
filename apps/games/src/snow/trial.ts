import { update, type Career, type Goal } from "@haffi/engine/progress";
import type { SnowFrame } from "./physics.ts";
import { gates } from "./piste.ts";

export const challenges: Goal[] = [
  { id: "snow.finish", title: "First tracks", objective: "Reach the valley", metric: "snow.runs", target: 1 },
  { id: "snow.gates", title: "Red and blue", objective: "Clear every gate in one run", metric: "snow.gates", target: gates.length },
  { id: "snow.style", title: "Show the mountain", objective: "Score 7,000 in one run", metric: "snow.points", target: 7000 },
];

export function scoreRun(career: Career, s: SnowFrame) {
  if (!s.finished) return [];
  return update(career, { add: { "snow.runs": 1 }, best: { "snow.gates": s.passed, "snow.points": s.points } }, challenges).earned;
}
