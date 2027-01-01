/** Starts a game in a worker, so that simulation and drawing stay together off the page's thread. Falls back to a fresh
 * canvas on the page for devices that expose WebGPU only there. */
export type Session<Command> = { send(c: Command): void; stop(): void };
type Told = { type: string; message?: string };

export async function launch<Setup, Command, Update extends Told>(
  holder: HTMLElement, setup: Setup, notify: (event: Update) => void,
  work: () => Worker, start: (canvas: HTMLCanvasElement) => Promise<Session<Command>>,
): Promise<Session<Command>> {
  function makeCanvas() {
    const canvas = document.createElement("canvas");
    canvas.className = "block h-full w-full";
    holder.replaceChildren(canvas);
    return canvas;
  }
  if ("transferControlToOffscreen" in HTMLCanvasElement.prototype) {
    let worker: Worker | undefined;
    try {
      const w = worker = work();
      const canvas = makeCanvas().transferControlToOffscreen();
      await new Promise<void>((resolve, reject) => {
        let started = false;
        w.onmessage = ({ data }: MessageEvent<Update>) => {
          if (!started && data.type === "failed") return reject(new Error(data.message));
          if (data.type === "ready") { started = true; resolve(); }
          notify(data);
        };
        w.onerror = e => started ? notify({ type: "failed", message: e.message } as Update) : reject(e);
        w.postMessage({ type: "start", canvas, setup }, [canvas]);
      });
      return { send: c => w.postMessage(c), stop: () => w.terminate() };
    } catch { worker?.terminate(); }
  }
  return start(makeCanvas());
}
