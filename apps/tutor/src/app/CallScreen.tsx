import { createEffect, createSignal, onSettled, Show } from "solid-js";
import { languages } from "../languages";
import { call } from "./call";
import { placeOrb, setOrb } from "./orb";
import { Icon } from "./ui";
import { view } from "./view";

function CallScreen(props: { state: NonNullable<ReturnType<typeof call>> }) {
  const [captions, setCaptions] = createSignal(true);
  let copy!: HTMLDivElement;
  let hangup!: HTMLButtonElement;
  const subject = () => languages[props.state.language];
  const caption = () => props.state.caption;
  let stage!: HTMLDivElement;
  // The orb travels here from the planet, or from the Call button when a lesson is open.
  onSettled(() => {
    const leave = placeOrb(stage, view.call);
    return () => {
      setOrb("rest");
      leave();
    };
  });
  createEffect(
    () => (props.state.status === "idle" ? "connecting" : props.state.status),
    setOrb,
  );
  createEffect(caption, () => {
    copy.scrollTop = 0;
  });
  createEffect(
    () => subject().name,
    () => hangup.focus(),
  );
  return (
    <section id="conversation" aria-label="Call Lingua" data-status={props.state.status}>
      <div class="call-title">
        <span>
          Lingua <i>·</i> <span id="subject">{subject().name}</span>
        </span>
        <time id="remaining" aria-label="Time remaining">
          {props.state.remaining}
        </time>
        <button
          id="call-cc"
          aria-label="Captions"
          title="Toggle captions"
          aria-pressed={captions() ? "true" : "false"}
          aria-controls="captions"
          onClick={() => setCaptions(!captions())}
        >
          <Icon name="captions" />
        </button>
      </div>
      <div class="call-stage">
        <div id="orb" ref={stage} aria-hidden="true" />
        <div id="call-state" role="status">
          {props.state.label}
        </div>
        <div id="call-copy" ref={copy}>
          <div id="captions" aria-live="polite" aria-atomic="true" hidden={!captions()}>
            <p
              id="reply"
              dir="auto"
              lang={caption()?.example ? subject().tag : "en"}
              class={{ target: !!caption()?.example }}
            >
              {caption()?.phrase}
            </p>
            <p id="call-reading" dir="auto">
              {caption()?.reading}
            </p>
          </div>
          <button id="call-replay" hidden={!props.state.canReplay} onClick={() => props.state.replay()}>
            <Icon name="replay" /> Replay
          </button>
        </div>
      </div>
      <div class="flex justify-center gap-4">
        <button
          id="mute"
          aria-pressed={props.state.muted ? "true" : "false"}
          onClick={() => props.state.mute()}
        >
          <Icon name="mic" />
          <span>{props.state.muted ? "Unmute" : "Mute"}</span>
        </button>
        <button id="hangup" ref={hangup} onClick={() => props.state.hangup()}>
          <Icon name="hangup" />
          End call
        </button>
      </div>
      <small>Try a phrase · Interrupt anytime</small>
    </section>
  );
}

export function Call() {
  return <Show when={call()}>{(state) => <CallScreen state={state()} />}</Show>;
}
