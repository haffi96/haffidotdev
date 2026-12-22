import { createEffect, For, Show } from "solid-js";
import { exampleVoices } from "../example-voices";
import { speakers } from "../voices";
import { language, lesson, recording, subject } from "./lesson";
import {
  chooseEngine, engineAvailable, example, mode, slow, speaker, toggleSpeed, type EngineMode,
} from "./playback";
import { Icon } from "./ui";
import { enginesOpen, menu, setEnginesOpen } from "./view";
import { pickVoice } from "./VoicePicker";

const engines: { id: EngineMode; label: string; hint: string }[] = [
  {
    id: "cloud",
    label: "Cloud",
    hint: "Choose a voice for the language you’re learning. Cloudflare generates the audio.",
  },
  { id: "device", label: "Device", hint: "Lingua Neural on your device. Downloads up to 75 MB." },
  { id: "basic", label: "Basic", hint: "Fast local speech with simpler pronunciation rules." },
];

function VoiceButton(props: { id: string; label: string; name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      id={props.id}
      class="voice-button flex items-center gap-1"
      aria-haspopup="dialog"
      aria-controls="speaker-picker"
      title={props.label + " · " + props.name}
      aria-label={props.label + ", " + props.name}
      onClick={() => props.onClick()}
    >
      <Icon name="voice" />
      <span>{props.name}</span>
      <Icon name="chevron" />
    </button>
  );
}

function Engines() {
  let toggle!: HTMLButtonElement;
  let list!: HTMLDivElement;
  const current = () => engines.find(({ id }) => id === mode())!;
  createEffect(enginesOpen, (open) => {
    if (open) list.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  });
  function move(event: KeyboardEvent & { currentTarget: HTMLButtonElement }) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const rows = Array.from(list.querySelectorAll<HTMLButtonElement>("button"));
    const i = rows.indexOf(event.currentTarget);
    rows[(i + (event.key === "ArrowUp" ? -1 : 1) + rows.length) % rows.length]!.focus();
  }
  return (
    <div id="player-picker">
      <span>Playback mode</span>
      <button
        type="button"
        id="mode"
        ref={toggle}
        class="flex items-center gap-1"
        title={"Playback mode · " + current().hint}
        aria-label={"Playback mode, " + current().label}
        aria-expanded={enginesOpen() ? "true" : "false"}
        aria-controls="engines"
        onClick={() => setEnginesOpen(!enginesOpen())}
      >
        <span class="flex items-center gap-1">
          <Icon name={current().id} />
          {current().label}
        </span>
        <Icon name="chevron" />
      </button>
      <div id="engines" role="group" aria-label="Playback mode" hidden={!enginesOpen()} ref={list}>
        <For each={engines.filter(({ id }) => engineAvailable(id, language()))}>
          {({ id, label, hint }) => (
            <button
              type="button"
              class="option"
              data-engine={id}
              aria-pressed={mode() === id ? "true" : "false"}
              onKeyDown={move}
              onClick={() => {
                chooseEngine(language(), id);
                setEnginesOpen(false);
                toggle.focus();
              }}
            >
              <Icon name={id} />
              <span>
                {label}
                <small>{hint}</small>
              </span>
              <Icon name="tick" />
            </button>
          )}
        </For>
      </div>
    </div>
  );
}

export function PlaybackSettings() {
  const exampleName = () =>
    exampleVoices(language()).find(([id]) => id === example())?.[1].name ?? "";
  return (
    <footer
      id="playback"
      data-menu="playback"
      aria-label="Voice and playback settings"
      hidden={menu() !== "playback"}
      inert={recording()}
    >
      <div>
        <span>English voice</span>
        <VoiceButton
          id="speaker"
          label="English voice"
          name={speakers[speaker()].name}
          onClick={() => pickVoice("english")}
        />
      </div>
      <Show when={mode() === "cloud"}>
        <div id="example-picker">
          <span>{subject().name + " voice"}</span>
          <VoiceButton
            id="example-voice"
            label={subject().name + " voice"}
            name={exampleName()}
            onClick={() => pickVoice("example")}
          />
        </div>
      </Show>
      <div>
        <span>{subject().name + " speed"}</span>
        <button
          type="button"
          id="speed"
          aria-label={"Slow " + subject().name + " playback"}
          aria-pressed={slow() ? "true" : "false"}
          onClick={toggleSpeed}
        >
          {slow() ? "Slow" : "Normal"}
        </button>
      </div>
      <Engines />
      <div>
        <a id="voice-settings" href={`/settings/voices#${language()}/${lesson().session}`}>
          Voice settings &amp; models →
        </a>
      </div>
      <a href="/speech/credits.txt" id="voice" target="_blank" rel="noopener" title="About these voices">
        {"Voice credits · " + subject().voice}
      </a>
    </footer>
  );
}
