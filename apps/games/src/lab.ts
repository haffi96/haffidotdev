/** Test hooks for scripts/shoot.ts. Loaded only on /lab. */
import type { FromWorker, ShotOptions, ToWorker } from "./play/messages.ts";

const worker = new Worker(new URL("./play/worker.ts", import.meta.url), { type: "module" });

const ask = <T extends FromWorker["type"]>(message: ToWorker, answer: T) =>
  new Promise<Extract<FromWorker, { type: T }>>((done, fail) => {
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === answer) done(data as Extract<FromWorker, { type: T }>);
      else if (data.type === "error") fail(new Error(data.message));
    };
    worker.onerror = (e) => fail(new Error(e.message));
    worker.postMessage(message);
  });

const encode = async ({ blob, ...rest }: Extract<FromWorker, { type: "shot" }>) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return JSON.stringify({ ...rest, png: btoa(text) });
};

Object.assign(window, {
  lab: async (options: ShotOptions) => encode(await ask({ type: "shoot", options }, "shot")),
  /** With options, sets a scene up. Without, moves it on by a sixtieth of a second. Returns the picture. */
  film: async (options?: ShotOptions) => encode(await ask({ type: "film", options }, "shot")),
  parity: async () => JSON.stringify((await ask({ type: "parity" }, "parity")).results),
});
