import { update, type Career, type Goal } from "@haffi/engine/progress";
import { gates } from "./course.ts";
import type { KayakFrame } from "./physics.ts";

export const challenges: Goal[] = [
  { id: "kayak.finish", title: "First descent", objective: "Reach the finish", metric: "kayak.runs", target: 1 },
  { id: "kayak.clean", title: "Thread the needle", objective: "Clear every gate in one run", metric: "kayak.gates", target: gates.length },
  { id: "kayak.fast", title: "Whitewater sprint", objective: "Finish within 75s including penalties", metric: "kayak.fast", target: 1 },
];

export function scoreRun(career: Career, frame: KayakFrame) {
  if (!frame.finished) return [];
  return update(career, {
    add: { "kayak.runs": 1 },
    best: { "kayak.gates": frame.passed, "kayak.fast": Number(frame.elapsed + frame.penalty <= 75) },
  }, challenges).earned;
}

export function clock(time: number) {
  const ticks = Math.round(time * 100);
  return Math.floor(ticks / 6000) + ":" + ((ticks % 6000) / 100).toFixed(2).padStart(5, "0");
}
