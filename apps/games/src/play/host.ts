/** Starts the game in a worker, or on the page where workers cannot draw, and passes messages between the two. */
import { Game } from "./game.ts";
import type { FromWorker, GameCommand, GameEvent, StartOptions } from "./messages.ts";

export const command = (game: Game, c: GameCommand) => {
  switch (c.type) {
    case "sound": game.sound = c.on; break;
    case "controls": game.controls = c.controls; break;
    case "resize": game.resize(c.width, c.height); break;
    case "fitting": game.fitting = c.turn; break;
    case "camera": game.camera(c.name); break;
    case "rider": void game.choose(c.id, c.gear); break;
    case "replay": game.replay(c.action); break;
    case "play": game.play(c.on, c.ocean); break;
    case "paddle": game.paddle(); break;
    case "teach": game.teach(c.on); break;
    case "pause": game.paused = c.on; break;
  }
};

export type Session = { send: (c: GameCommand) => void; stop: () => void; where: "worker" | "page" };

const canvasIn = (holder: HTMLElement) => {
  const canvas = document.createElement("canvas");
  canvas.className = "block h-full w-full";
  holder.replaceChildren(canvas);
  return canvas;
};

const inWorker = (holder: HTMLElement, options: StartOptions, emit: (e: GameEvent) => void) =>
  new Promise<Session>((done, fail) => {
    const canvas = canvasIn(holder);
    if (!canvas.transferControlToOffscreen) return fail(new Error("No offscreen canvas."));
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const refuse = (message: string) => {
      worker.terminate();
      fail(new Error(message));
    };
    worker.onerror = (e) => refuse(e.message);
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === "ready") done({ where: "worker", send: (c) => worker.postMessage(c), stop: () => worker.terminate() });
      else if (data.type === "refused") refuse(data.message);
      else if (data.type !== "shot" && data.type !== "parity") emit(data);
    };
    const offscreen = canvas.transferControlToOffscreen();
    worker.postMessage({ type: "start", canvas: offscreen, options }, [offscreen]);
  });

export const startSession = async (holder: HTMLElement, options: StartOptions, emit: (e: GameEvent) => void): Promise<Session> => {
  try {
    return await inWorker(holder, options, emit);
  } catch {
    // Some browsers offer WebGPU only on the page. A canvas can be handed over once, so this needs a new one.
    const game = await Game.create(canvasIn(holder), { ...options, emit });
    game.resize(options.width, options.height);
    game.start();
    return { where: "page", send: (c) => command(game, c), stop: () => game.stop() };
  }
};
