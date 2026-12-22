import { createEffect, createSignal, For, Show } from "solid-js";
import { exampleVoices, isExampleVoice } from "../example-voices";
import { defaultSpeaker, isKokoroSpeaker, isSpeaker } from "../voices";
import { language, subject } from "./lesson";
import {
  availableSpeakers, chooseExample, chooseSpeaker, example, playSample, sampleStatus, speaker,
  stateOf, stop, stopSample, type Source,
} from "./playback";
import { Dialog, Icon } from "./ui";
import { setEnginesOpen } from "./view";

type Kind = "english" | "example";
type Voice = { id: string; name: string; hint: string; model?: string };
const [picking, setPicking] = createSignal<Kind>();

export function pickVoice(kind: Kind) {
  stop();
  setEnginesOpen(false);
  setPicking(kind);
}

function VoiceRow(props: { voice: Voice; english: boolean; onChoose: () => void }) {
  let source: Source | undefined;
  const sample = () => (source ??= { kind: "sample", id: props.voice.id });
  const selected = () => props.voice.id === (props.english ? speaker() : example());
  const title = () => "Preview " + props.voice.name;
  return (
    <div class="speaker-row">
      <button
        class="sample"
        title={title()}
        aria-label={stateOf(sample()) ? "Stop preview" : title()}
        data-playing={stateOf(sample())}
        aria-pressed={stateOf(sample()) && "true"}
        onClick={() => void playSample(sample(), props.english ? undefined : language())}
      >
        <Icon name="sample" />
      </button>
      <button
        class="option"
        data-speaker={props.voice.id}
        aria-pressed={selected() ? "true" : "false"}
        onClick={() => {
          const { id } = props.voice;
          if (props.english && isSpeaker(id)) chooseSpeaker(id);
          if (!props.english && isExampleVoice(language(), id)) chooseExample(language(), id);
          props.onChoose();
        }}
      >
        <span>
          <b>{props.voice.name + (props.english && props.voice.id === defaultSpeaker ? " · Default" : "")}</b>
          <small>{props.voice.hint}</small>
        </span>
        <Icon name="tick" />
      </button>
    </div>
  );
}

export function VoicePicker() {
  let picker!: HTMLDialogElement;
  const english = () => picking() === "english";
  const name = () => (english() ? "English" : subject().name);
  const voices = (): Voice[] => {
    if (!picking()) return [];
    const list = english() ? Object.entries(availableSpeakers) : exampleVoices(language());
    let group = "";
    return list.map(([id, { name, hint }]) => {
      const model = isKokoroSpeaker(id) ? "Kokoro 82M" : "Deepgram Aura-2";
      const heading = english() && model !== group ? (group = model) : undefined;
      return { id, name, hint, model: heading };
    });
  };
  createEffect(picking, (kind) => {
    if (kind) picker.showModal();
    else picker.close();
  });
  const close = () => {
    stopSample();
    setPicking(undefined);
  };
  return (
    <Dialog
      id="speaker-picker"
      class="sheet"
      title="speaker-title"
      hint="speaker-hint"
      ref={(element) => (picker = element)}
      onDismiss={close}
      onClose={close}
    >
      <button class="dismiss" aria-label="Close" onClick={close}>
        <Icon name="close" />
      </button>
      <h2 id="speaker-title">{name() + " voice"}</h2>
      <p id="speaker-hint">
        {english()
          ? "For English explanations and calls. Kokoro can take a few seconds to start."
          : "This voice reads " + name() + " words and phrases in lessons and calls."}
      </p>
      <div class="speakers">
        <For each={voices()}>
          {(voice) => (
            <>
              <Show when={voice.model}>
                <h3>{voice.model}</h3>
              </Show>
              <VoiceRow voice={voice} english={english()} onChoose={close} />
            </>
          )}
        </For>
      </div>
      <div id="sample-status" role="status">
        {sampleStatus() || "Tap play to listen. Tap a name to choose."}
      </div>
    </Dialog>
  );
}
