/** Appearance is independent of mesh generation. Kits swap instantly on any rider. */
import type { Character } from "./cast.ts";

export type Item = { id: string; name: string; level: number };

/** Games can also use this for another slot, such as helmets. The first option is always available. */
export function unlocked<T extends readonly [Item, ...Item[]]>(items: T, id: unknown, level: number): T[number] {
  return items.find(item => item.id === id && item.level <= level) ?? items[0];
}

export const BOARDS = [
  { id: "classic", name: "Classic", level: 1 },
  { id: "reef", name: "Reef", level: 2 },
  { id: "solstice", name: "Solstice", level: 4 },
] as const;

export const OUTFITS = [
  { id: "signature", name: "Signature", level: 1 },
  { id: "horizon", name: "Horizon", level: 3 },
  { id: "nightfall", name: "Nightfall", level: 5 },
] as const;

export const GEAR_UNLOCKS = [
  ...BOARDS.map(item => ({ ...item, kind: "board" as const })),
  ...OUTFITS.map(item => ({ ...item, kind: "outfit" as const })),
].filter(item => item.level > 1).sort((a, b) => a.level - b.level);

export type Gear = { board: typeof BOARDS[number]["id"]; outfit: typeof OUTFITS[number]["id"] };
export const DEFAULT_GEAR: Gear = { board: BOARDS[0].id, outfit: OUTFITS[0].id };

export function availableGear(gear: unknown, level: number): Gear {
  if (!gear || typeof gear !== "object") return DEFAULT_GEAR;
  return {
    board: unlocked(BOARDS, "board" in gear && gear.board, level).id,
    outfit: unlocked(OUTFITS, "outfit" in gear && gear.outfit, level).id,
  };
}

/** Linear colours for the shader and the swatches. Signature kits keep the rider's original palette. */
export function palette(who: Character, gear: Gear): Pick<Character["colors"], "main" | "second" | "trim" | "board"> {
  const board: Character["colors"]["board"] = gear.board === "reef" ? [0.016, 0.55, 0.53]
    : gear.board === "solstice" ? [0.038, 0.016, 0.14] : who.colors.board;
  const { main, second, trim } = who.colors;
  if (gear.outfit === "horizon") return { main: [0.96, 0.73, 0.36], second: [0.016, 0.113, 0.235], trim: [0.96, 0.085, 0.045], board };
  if (gear.outfit === "nightfall") return { main: [0.021, 0.012, 0.08], second: [0.29, 0.075, 0.52], trim: [0.25, 0.97, 0.59], board };
  return { main, second, trim, board };
}
