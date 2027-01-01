import { start } from "./run.ts";
import type { Command, Session, Start, Update } from "./session.ts";

let session: Session | undefined;
const notify = (e: Update) => self.postMessage(e);
self.onmessage = async ({ data }: MessageEvent<Start | Command>) => {
  try {
    if (data.type === "start") session = await start(data.canvas, data.setup, notify);
    else session?.send(data);
  } catch (error) { notify({ type: "failed", message: String(error) }); }
};
