import type { ExampleVoice } from "./example-voices";
import { VoiceClient, WebSocketVoiceTransport } from "agents/voice/client";
import { speakers, type Speaker } from "./voices";
import { languages, type Language } from "./languages";

const byId = (id: string) => document.getElementById(id)!;
const panel = byId("conversation");
const mute = byId("mute");
const hangup = byId("hangup");
const state = byId("call-state");

export function startCall(
  language: Language,
  session: string,
  speaker: Speaker,
  example: ExampleVoice,
  done: (notice: string) => void,
) {
  const options = { agent: "call", name: language, query: { session, speaker, example } };
  const transport = new WebSocketVoiceTransport(options);
  const client = new VoiceClient({ ...options, transport, maxTranscriptMessages: 4 });
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let ready = false;
  const started = Date.now();
  const clock = window.setInterval(() => {
    // Flux drops idle sockets. Send only synthetic silence while muted.
    if (client.isMuted && transport.connected) transport.sendBinary(new ArrayBuffer(2560));
    const left = Math.max(0, 300 - Math.floor((Date.now() - started) / 1000));
    byId("remaining").textContent = Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
    if (!left) finish("Five minutes are up. Start another call to continue.");
  }, 1000);
  function finish(notice = "") {
    if (signal.aborted) return;
    lifetime.abort();
    clearInterval(clock);
    client.disconnect();
    panel.hidden = true;
    document.querySelector("main")!.hidden = document.querySelector("header")!.hidden = false;
    done(notice);
  }
  function update() {
    const status = client.status;
    panel.dataset.status = status;
    state.textContent =
      status === "speaking"
        ? "Scribe is speaking"
        : status === "thinking"
          ? "Thinking…"
          : client.isMuted
            ? "Muted"
            : status === "listening"
              ? "Listening"
              : "Connecting…";
    mute.setAttribute("aria-pressed", String(client.isMuted));
    mute.querySelector("span")!.textContent = client.isMuted ? "Unmute" : "Mute";
  }
  function captions() {
    const last = client.transcript.at(-1);
    const user = last?.role === "user" ? last : client.transcript.at(-2);
    byId("heard").textContent = client.interimTranscript || user?.text || "";
    byId("reply").textContent = last?.role === "assistant" ? last.text : "";
    byId("captions").scrollTop = byId("captions").scrollHeight;
  }
  document.querySelector("main")!.hidden = document.querySelector("header")!.hidden = true;
  byId("subject").textContent = languages[language].name + " · " + speakers[speaker].name;
  byId("orb").style.removeProperty("--level");
  byId("remaining").textContent = "5:00";
  panel.hidden = false;
  captions();
  update();
  hangup.focus();
  hangup.addEventListener("click", () => finish(), { signal });
  mute.addEventListener("click", () => client.toggleMute(), { signal });
  window.addEventListener("pagehide", () => finish(), { signal });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") finish();
    },
    { signal },
  );
  client.addEventListener("connectionchange", (connected) =>
    queueMicrotask(() => {
      if (connected && !signal.aborted)
        void client
          .startCall()
          .catch(() => finish("Couldn’t start call audio. Check microphone access."));
    }),
  );
  client.addEventListener("connectiondiagnostic", (event) => {
    if (event.type === "close")
      finish(
        event.code === 4001
          ? "Message limit reached. Try again in a minute."
          : "Call disconnected. Try again in a minute.",
      );
  });
  client.addEventListener("statuschange", () => {
    if (client.status === "listening") ready = true;
    update();
  });
  client.addEventListener("audiolevelchange", (level) =>
    byId("orb").style.setProperty("--level", String(Math.min(1, level * 7))),
  );
  client.addEventListener("mutechange", update);
  client.addEventListener("transcriptchange", captions);
  client.addEventListener("interimtranscript", captions);
  client.addEventListener("error", (error) => {
    if (!error || signal.aborted) return;
    if (error.includes("Microphone")) finish("Allow microphone access to call Scribe.");
    else if (!ready || error.includes("connection"))
      finish("Couldn’t connect to Scribe. Try again in a minute.");
    else byId("reply").textContent = "Couldn’t hear a reply. Try again.";
  });
  client.connect();
}
