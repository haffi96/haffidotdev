import type { RiderId } from "@haffi/engine/rider/cast";
import type { KayakFrame, KayakInput } from "./physics.ts";
import type { Run } from "./replay.ts";

export type Mode = "menu" | "race" | "replay" | "finish";
export type Setup = { rider: RiderId; width: number; height: number; reduced: boolean; mobile: boolean };
export type Start = { type: "start"; canvas: OffscreenCanvas; setup: Setup };
export type Command =
  | { type: "resize"; width: number; height: number }
  | { type: "input"; keys: KayakInput }
  | { type: "pause"; on: boolean }
  | { type: "rider"; id: RiderId }
  | { type: "menu" }
  | { type: "race"; ghost?: Run }
  | { type: "replay"; run: Run }
  | { type: "seek"; seconds: number };
export type Update =
  | { type: "ready"; rider: RiderId }
  | { type: "failed"; message: string }
  | { type: "frame"; frame: KayakFrame }
  | { type: "finish"; frame: KayakFrame; run?: Run };
export type Session = { send(c: Command): void; stop(): void };
export type Notify = (event: Update) => void;

/** Keep simulation and drawing together. Fall back to a fresh canvas on
 * devices that expose WebGPU only on the main thread. */
export async function launch(holder: HTMLElement, setup: Setup, notify: Notify): Promise<Session> {
  function makeCanvas() {
    const canvas = document.createElement("canvas");
    canvas.className = "block h-full w-full";
    holder.replaceChildren(canvas);
    return canvas;
  }
  if ("transferControlToOffscreen" in HTMLCanvasElement.prototype) {
    let worker: Worker | undefined;
    try {
      const w = worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      const canvas = makeCanvas().transferControlToOffscreen();
      await new Promise<void>((resolve, reject) => {
        let started = false;
        w.onmessage = ({ data }: MessageEvent<Update>) => {
          if (!started && data.type === "failed") return reject(new Error(data.message));
          if (data.type === "ready") { started = true; resolve(); }
          notify(data);
        };
        w.onerror = e => started ? notify({ type: "failed", message: e.message }) : reject(e);
        w.postMessage({ type: "start", canvas, setup } satisfies Start, [canvas]);
      });
      return { send: c => w.postMessage(c), stop: () => w.terminate() };
    } catch { worker?.terminate(); }
  }
  return (await import("./run.ts")).start(makeCanvas(), setup, notify);
}
