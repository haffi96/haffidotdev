import { center, gates } from "../kayak/course.ts";
import type { KayakFrame, KayakInput } from "../kayak/physics.ts";

// Each letter holds a normal keyboard combination for one 625 ms stroke.
// Sweep out of the main channel and backpaddle into the lee at 329 m.
const eddy = "·RBRBrSrrrrrrlrRRlllllB";
const inputs: Record<string, KayakInput> = {};
for (const [key, left, right, back] of [
  ["·", false, false, false],
  ["B", true, true, false],
  ["R", false, true, false],
  ["S", false, false, true],
  ["l", true, false, true],
  ["r", false, true, true],
] as const)
  inputs[key] = { left, right, back, roll: false };

/** Capture driver. Sample at 60 Hz, choosing the gate line every other tick. */
export function raceLine(detour: boolean) {
  let last = 0,
    velocity = 0,
    tick = 0;
  const keys = { left: false, right: false, back: false, roll: false };
  return (state: KayakFrame) => {
    if (tick % 2 === 0) {
      const [x, , z] = state.position;
      const offset = x - center(z);
      velocity += 0.24 * ((offset - last) * 30 - velocity);
      last = offset;
      const gate = gates[state.nextGate];
      const error = (gate ? gate.x - center(gate.z) : 0) - offset - velocity * 1.1;
      keys.left = error < 1.5;
      keys.right = error > -1.5;
    }
    const stroke = Math.floor((tick++ / 60 - 45) / 0.625);
    return detour && stroke >= 0 && stroke < eddy.length ? inputs[eddy[stroke]!]! : keys;
  };
}
