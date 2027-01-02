import type { RiderId } from "@haffi/engine/rider/cast";
import { launch as start, type Session as Running } from "../play/launch.ts";
import type { Seat } from "../play/seat.ts";
import type { SnowFrame, SnowInput } from "./physics.ts";
import type { Run } from "./tape.ts";

export type Mode = "menu" | "race" | "replay" | "finish";
export type Setup = { rider: RiderId; seat: Seat; width: number; height: number; reduced: boolean; mobile: boolean };
export type Start = { type: "start"; canvas: OffscreenCanvas; setup: Setup };
export type Command =
  | { type: "resize"; width: number; height: number }
  | { type: "input"; keys: SnowInput }
  | { type: "pause"; on: boolean }
  | { type: "camera"; seat: Seat }
  | { type: "rider"; id: RiderId }
  | { type: "menu" }
  | { type: "race"; ghost?: Run }
  | { type: "replay"; run: Run }
  | { type: "seek"; seconds: number };
export type Update =
  | { type: "ready"; rider: RiderId }
  | { type: "failed"; message: string }
  /** `clock` is how far into the run or the replay this is, in seconds. */
  | { type: "frame"; frame: SnowFrame; clock: number }
  | { type: "finish"; frame: SnowFrame; run?: Run };
export type Session = Running<Command>;
export type Notify = (event: Update) => void;

export const launch = (holder: HTMLElement, setup: Setup, notify: Notify): Promise<Session> => start(holder, setup, notify,
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  async (canvas) => (await import("./run.ts")).start(canvas, setup, notify));
