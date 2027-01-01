import type { RiderId } from "@haffi/engine/rider/cast";

/** The foot each rider likes in front: 1 for the left, which is regular, and -1 for the right, goofy. */
export const STANCES: Record<RiderId, 1 | -1> = { woman: 1, man: -1, kai: 1, ines: -1 };
