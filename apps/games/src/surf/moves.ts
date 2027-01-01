/** Names what the surfer just did, from the ride. Scores and combos can be built on the moves this reports. */
import type { Surfer } from "./surfer.ts";

const releases = { kick: "Kickflip", heel: "Heelflip", double: "Double kickflip", shove: "360 Shove-it", tre: "Tre flip" } as const;

export type Move =
  | {
      type: "air"; name: string;
      /** Half turns of the rider, positive towards the wave. */
      halves: number; flips: number;
      grab: boolean; style?: "Nose reach" | "Tail tweak";
      kickflip: boolean; release?: (typeof releases)[keyof typeof releases];
      seconds: number; height: number; quality: number;
    }
  | { type: "turn"; name: "Bottom turn" | "Cutback" | "Snap" | "Lip rebound"; degrees: number; /** Hardest push through the legs, in rider weights. */ load: number }
  | { type: "barrel"; name: "Barrel"; seconds: number }
  | { type: "fall"; name: "Wipeout"; cause: string };

export class Moves {
  #turn = { angle: 0, load: 0, u: 0, quiet: 0, rebound: false };
  #rate = 0;
  #grabbed = 0;
  #covered = 0;
  #nose = 0;
  #tail = 0;

  /** Call once a step, after the surfer has moved. Takes the board's events. */
  watch(surfer: Surfer, dt: number): Move[] {
    const { board } = surfer;
    const found: Move[] = [];
    if (board.airborne && surfer.grab > 0.6) {
      this.#grabbed += dt;
      if (surfer.trick > 0.65) this.#nose += dt;
      if (surfer.trick < -0.65) this.#tail += dt;
    }
    for (const e of board.events.splice(0)) {
      if (e.type === "takeoff") this.#grabbed = this.#nose = this.#tail = 0;
      if (e.type === "fall") found.push({ type: "fall", name: "Wipeout", cause: e.cause });
      if (e.type === "land" && board.manned && e.quality > 0 && e.air > 0.6) {
        // The climb and the landing are part of a flip, so it is complete well before a full circle.
        const flips = Math.sign(e.flip) * Math.trunc((Math.abs(e.flip) + 130) / 360) || 0;
        // A flip off a steep face comes round to the side by itself.
        const halves = Math.sign(e.spin) * Math.trunc((Math.abs(e.spin) + (flips ? 20 : 60)) / 180) || 0;
        const grab = this.#grabbed > 0.25;
        const style = grab && Math.max(this.#nose, this.#tail) > 0.17 ? (this.#nose > this.#tail ? "Nose reach" : "Tail tweak") : undefined;
        const release = surfer.release && surfer.kick >= 1 ? releases[surfer.release] : undefined;
        const base = nameAir(halves, flips, grab && !style);
        const parts = [release, base !== "Straight air" && base, style].filter(Boolean);
        found.push({
          type: "air", name: parts.join(" + ") || base, halves, flips, grab, style,
          release, kickflip: release === "Kickflip", seconds: e.air, height: e.height, quality: e.quality,
        });
      }
    }
    this.#carve(surfer, dt, found);
    if (surfer.covered && board.manned) this.#covered += dt;
    else {
      if (this.#covered > 1 && board.manned) found.push({ type: "barrel", name: "Barrel", seconds: this.#covered });
      this.#covered = 0;
    }
    return found;
  }

  #carve({ board, pump }: Surfer, dt: number, found: Move[]) {
    const t = this.#turn;
    this.#rate += ((board.airborne || !board.manned ? 0 : board.turning) - this.#rate) * (1 - Math.exp(-dt * 9));
    const rate = this.#rate;
    if (Math.abs(rate) > 0.3 && (t.angle === 0 || Math.sign(rate) === Math.sign(t.angle))) {
      if (!t.angle) t.u = board.contact.u;
      t.rebound ||= pump > 0.35 && rate < 0;
      t.angle += rate * dt;
      t.load = Math.max(t.load, board.load);
      t.quiet = 0;
    } else if (t.angle && (t.quiet += dt) > 0.12) {
      const degrees = Math.abs((t.angle * 180) / Math.PI);
      if (degrees > 25 && (t.load > 1.4 || t.rebound) && board.manned && board.afloat)
        found.push({ type: "turn", name: t.rebound ? "Lip rebound" : t.angle > 0 ? "Bottom turn" : t.u > 45 ? "Snap" : "Cutback", degrees, load: t.load });
      this.#turn = { angle: 0, load: 0, u: 0, quiet: 0, rebound: false };
    }
  }
}

const nameAir = (halves: number, flips: number, grab: boolean) => {
  const flip = flips ? `${Math.abs(flips) > 1 ? "Double " : ""}${flips > 0 ? "backflip" : "frontflip"}` : "";
  const spin = Math.abs(halves) >= 1 ? `${Math.abs(halves) * 180}` : "";
  const name = [flip, spin].filter(Boolean).join(" ") || "Straight air";
  const full = /^\d/.test(name) ? `Air ${name}` : name;
  return (full[0]!.toUpperCase() + full.slice(1)) + (grab ? " with a grab" : "");
};
