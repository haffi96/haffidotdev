/** Runs the game away from the page, so that menus and page activity cannot stall it. */
import { Unsupported } from "@haffi/engine/gpu/device";
import { Game } from "./game.ts";
import { command } from "./host.ts";
import type { FromWorker, ToWorker } from "./messages.ts";

const send = (message: FromWorker) => (self as unknown as Worker).postMessage(message);
let game: Game | undefined;

self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  try {
    switch (data.type) {
      case "start":
        try {
          game = await Game.create(data.canvas, { ...data.options, emit: send });
        } catch (error) {
          return send({ type: "refused", message: String(error), unsupported: error instanceof Unsupported });
        }
        game.resize(data.options.width, data.options.height);
        game.start();
        return send({ type: "ready" });
      case "shoot": return send(await (await import("./shoot.ts")).shoot(data.options));
      case "film": return send(await (await import("./shoot.ts")).film(data.options));
      case "parity": return send(await (await import("./shoot.ts")).parity());
      default: if (game) command(game, data);
    }
  } catch (error) {
    send({ type: "error", message: String(error) });
  }
};
