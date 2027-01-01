/** Persistent milestones shared by every sport. One goal awards one star, once.
 * Keep rules in each game. Only plain counters and stable IDs cross versions. */
export type Metrics = Record<string, number>;
export type Goal = {
  id: string;
  title: string;
  objective: string;
  metric: string;
  target: number;
};
export type Career = { records: Metrics; stars: string[] };
export type Result = { add?: Metrics; best?: Metrics };

export const LEVELS = [0, 1, 3, 6, 10] as const;
export const levelFor = (stars: number) => LEVELS.filter(n => stars >= n).length;
export const emptyCareer = (): Career => ({ records: {}, stars: [] });

const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
export const restore = (raw: string | null): Career => {
  if (!raw) return emptyCareer();
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data.stars) || !data.records || typeof data.records !== "object") return emptyCareer();
    return {
      records: Object.fromEntries(Object.entries(data.records).filter(([, value]) => valid(value))) as Metrics,
      stars: [...new Set<string>(data.stars.filter((s: unknown) => typeof s === "string"))],
    };
  } catch {
    return emptyCareer();
  }
};

export function update(career: Career, result: Result, goals: readonly Goal[]) {
  const { records, stars } = career;
  let changed = false;
  for (const [key, delta] of Object.entries(result.add ?? {})) {
    if (valid(delta) && delta > 0) {
      records[key] = (records[key] ?? 0) + delta;
      changed = true;
    }
  }
  for (const [key, value] of Object.entries(result.best ?? {})) {
    if (valid(value) && value > (records[key] ?? 0)) {
      records[key] = value;
      changed = true;
    }
  }
  const earned = goals.filter(goal => (records[goal.metric] ?? 0) >= goal.target && !stars.includes(goal.id));
  stars.push(...earned.map(goal => goal.id));
  return { changed: changed || earned.length > 0, earned };
}
