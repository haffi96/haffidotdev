import { createSignal } from "solid-js";
import type { CallCaption } from "../call-clip";
import type { Language } from "../languages";

export type CallState = {
  language: Language;
  status: "idle" | "connecting" | "listening" | "thinking" | "speaking";
  label: string;
  caption?: CallCaption;
  remaining: string;
  muted: boolean;
  canReplay: boolean;
  hangup: () => void;
  mute: () => void;
  replay: () => void;
};

const [call, setCall] = createSignal<CallState>();
const [level, setLevel] = createSignal(0);
export { call, level, setCall, setLevel };

// The voice client is only needed for calls. Fetch it once the page is idle, so a
// tap on Call can still open audio straight away.
let session: Promise<typeof import("./call-session")> | undefined;
export function loadCalls() {
  session ??= import("./call-session").catch((error) => {
    session = undefined;
    throw error;
  });
  return session;
}
