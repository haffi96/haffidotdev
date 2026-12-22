import { exampleVoices, type ExampleVoice } from "./example-voices";
import { callPlayer, CallTransport } from "./call-player";
import { callSilence, turnFeedback, type CallCaption } from "./call-clip";
import { VoiceClient } from "agents/voice/client";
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
  pace: "normal" | "slow",
  done: (notice: string) => void,
) {
  const options = { agent: "call", name: language, query: { session, speaker, example, pace } };
  const transport = new CallTransport(options);
  const client = new VoiceClient({ ...options, transport, maxTranscriptMessages: 4 });
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const replay = byId("call-replay");
  const subject = languages[language];
  const voice = exampleVoices(language).find(([id]) => id === example)![1].name;
  const player = callPlayer(show, update, () => {
    if (!signal.aborted) show({ phrase: "Couldn’t play that audio.", example: false });
  });
  let interrupted = false;
  let notice = "";
  let loud = 0;
  let ready = false;
  transport.onclip = (data) => {
    if (!signal.aborted && !interrupted) player.enqueue(data);
  };
  transport.oninterrupt = interrupt;
  function interrupt() {
    interrupted = true;
    notice = "";
    player.stop();
    show();
  }
  const started = Date.now();
  const clock = window.setInterval(() => {
    // Flux drops idle sockets. Send only synthetic silence while muted.
    if (client.isMuted && transport.connected) transport.sendBinary(callSilence("keepalive"));
    const left = Math.max(0, 300 - Math.floor((Date.now() - started) / 1000));
    byId("remaining").textContent = Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
    if (!left) finish("Five minutes are up. Start another call to continue.");
  }, 1000);
  function finish(notice = "") {
    if (signal.aborted) return;
    lifetime.abort();
    clearInterval(clock);
    player.close();
    client.disconnect();
    panel.hidden = true;
    document.querySelector("main")!.hidden = document.querySelector("header")!.hidden = false;
    done(notice);
  }
  function show(caption?: CallCaption) {
    const reply = byId("reply");
    reply.textContent = caption?.phrase ?? "";
    reply.lang = caption?.example ? subject.tag : "en";
    reply.classList.toggle("target", !!caption?.example);
    byId("call-reading").textContent = caption?.reading ?? "";
    byId("call-copy").scrollTop = 0;
    if (caption && player.playing)
      state.textContent = caption.fallback
        ? "Using English voice"
        : caption.example
          ? subject.name + " · " + voice
          : "English · " + speakers[speaker].name;
  }
  function update() {
    if (signal.aborted) return;
    const listening = client.status === "listening";
    panel.dataset.status = player.playing ? "speaking" : client.status;
    if (!player.playing) {
      state.textContent =
        client.status === "thinking"
          ? "Thinking…"
          : client.status === "speaking"
            ? "Preparing audio…"
            : client.isMuted
              ? "Muted"
              : listening
                ? "Listening"
                : "Connecting…";
      if (listening && notice) state.textContent = client.isMuted ? "Muted · " + notice : notice;
      if (listening && player.example) show(player.example);
    }
    replay.hidden = player.playing || !listening || !player.example;
    mute.setAttribute("aria-pressed", String(client.isMuted));
    mute.querySelector("span")!.textContent = client.isMuted ? "Unmute" : "Mute";
  }
  document.querySelector("main")!.hidden = document.querySelector("header")!.hidden = true;
  byId("subject").textContent = subject.name;
  byId("orb").style.removeProperty("--level");
  byId("remaining").textContent = "5:00";
  panel.hidden = false;
  show();
  update();
  hangup.focus();
  replay.addEventListener("click", () => player.replay(), { signal });
  const toggle = byId("call-cc");
  toggle.addEventListener(
    "click",
    () => {
      const captions = byId("captions");
      captions.hidden = !captions.hidden;
      toggle.setAttribute("aria-pressed", String(!captions.hidden));
    },
    { signal },
  );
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
    if (client.status === "thinking" || client.status === "speaking") interrupted = false;
    update();
  });
  client.addEventListener("audiolevelchange", (level) => {
    byId("orb").style.setProperty("--level", String(Math.min(1, level * 7)));
    // Match VoiceClient's two consecutive loud mic frames for barge-in.
    loud = player.playing && !client.isMuted && level > 0.05 ? loud + 1 : 0;
    if (loud === 2) {
      interrupt();
      client.sendJSON({ type: "interrupt" });
    }
  });
  client.addEventListener("mutechange", (muted) => {
    // End the pending utterance without waiting for idle keepalives or
    // interrupting an answer that is already playing.
    if (muted && transport.connected) transport.sendBinary(callSilence("mute"));
    update();
  });
  client.addEventListener("transcriptchange", (messages) => {
    const last = messages.at(-1);
    if (last?.role === "user") {
      notice = "";
      player.stop();
      show({ phrase: last.text, example: false });
    }
  });
  client.addEventListener("turnmetrics", (turn) => {
    if (signal.aborted || interrupted || turn.source !== "speech") return;
    const feedback = turnFeedback(turn, client.transcript.at(-1));
    if (!feedback) return;
    notice = feedback.notice;
    if (feedback.caption) show({ phrase: feedback.caption, example: false });
    update();
  });
  // Keep the example visible while the caller tries it. Flux's English
  // interim guesses can look very different from the final transcript.
  client.addEventListener("interimtranscript", (text) => {
    if (text === "" && !player.playing) state.textContent = "Thinking…";
  });
  client.addEventListener("voiceerror", ({ code }) => {
    if (code === "stt_startup_failed") finish("Couldn’t start speech recognition. Try again in a minute.");
    if (code === "stt_connection_lost") finish("Speech recognition disconnected. Start another call.");
  });
  client.addEventListener("error", (error) => {
    if (!error || signal.aborted) return;
    if (error.includes("Microphone")) finish("Allow microphone access to call Lingua.");
    else if (!ready) finish("Couldn’t connect to Lingua. Try again in a minute.");
    else if (!player.playing) show({ phrase: "Couldn’t hear a reply. Try again.", example: false });
  });
  client.connect();
}
