import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { collectionOf, languages } from "../languages";
import { loadCalls } from "./call";
import {
  callLingua, draft, finishRecording, language, locked, markInteracted, recording, setDraft,
  startRecording, subject, submit,
} from "./lesson";
import { PlaybackSettings } from "./PlaybackSettings";
import { play, reader, stateOf, stop, togglePause, type Source } from "./playback";
import { record } from "./recorder";
import { Icon } from "./ui";
import { menu, openMenu, status, view } from "./view";

function Reader() {
  const paused = () => reader()?.state === "paused";
  return (
    <div
      id="reader"
      role="group"
      aria-label="Read aloud controls"
      hidden={!reader()}
      data-state={reader()?.state}
    >
      <span id="reader-status" role="status">
        {reader()?.message}
      </span>
      <button
        id="pause"
        type="button"
        title={paused() ? "Resume" : "Pause"}
        aria-label={paused() ? "Resume" : "Pause"}
        onClick={() => void togglePause()}
      >
        <Icon name="pause" />
        <Icon name="play" />
      </button>
      <button id="stop" type="button" aria-label="Stop" title="Stop" onClick={stop}>
        <Icon name="stop" />
      </button>
    </div>
  );
}

function Letters() {
  function insert(letter: string) {
    const { text } = view;
    if (text.value.length - (text.selectionEnd - text.selectionStart) + letter.length <= text.maxLength)
      text.setRangeText(letter, text.selectionStart, text.selectionEnd, "end");
    setDraft(text.value);
    text.focus();
  }
  return (
    <div id="letters" role="group" aria-label="Special characters">
      <For each={subject().letters.split(" ")}>
        {(letter) => (
          <button
            type="button"
            disabled={locked()}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => insert(letter)}
          >
            {letter}
          </button>
        )}
      </For>
    </div>
  );
}

function Typing() {
  let typing!: HTMLDivElement;
  let multiline = false;
  const preview: Source = { kind: "phrase" };

  // Keep a short draft on one line without double-reflowing on every keystroke.
  function fit() {
    const { text } = view;
    if (!text.value) {
      if (multiline) {
        typing.classList.remove("multiline");
        multiline = false;
      }
      text.style.height = "";
      return;
    }
    text.style.height = "0px";
    let height = text.scrollHeight;
    if (!multiline && height > 64) {
      typing.classList.add("multiline");
      multiline = true;
      height = text.scrollHeight;
    } else if (multiline && height <= 44 && !text.value.includes("\n")) {
      typing.classList.remove("multiline");
      multiline = false;
      height = text.scrollHeight;
      if (height > 64) {
        typing.classList.add("multiline");
        multiline = true;
        height = text.scrollHeight;
      }
    }
    text.style.height = height + "px";
  }
  createEffect(draft, fit);
  onSettled(() => {
    let width = 0;
    const resized = new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      fit();
    });
    resized.observe(view.text.form!);
    return () => resized.disconnect();
  });

  return (
    <div id="typing" ref={typing} hidden={recording()}>
      <div class="compose-row">
        <button
          type="button"
          id="settings"
          data-menu="playback"
          disabled={locked()}
          aria-controls="playback"
          aria-expanded={menu() === "playback" ? "true" : "false"}
          aria-label="Voice and playback settings"
          title="Voice and playback settings"
          onClick={() => openMenu(menu() === "playback" ? undefined : "playback")}
        >
          <Icon name="settings" />
        </button>
        <textarea
          id="text"
          ref={(element) => (view.text = element)}
          dir="auto"
          aria-label="Message your tutor"
          rows="1"
          maxlength="2000"
          required
          placeholder="Message Lingua…"
          autocapitalize={language() === "klingon" ? "off" : "sentences"}
          spellcheck={collectionOf(language()) === "Natural" ? "true" : "false"}
          readonly={locked()}
          value={draft()}
          onInput={(event) => {
            markInteracted();
            setDraft(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
              event.preventDefault();
              event.currentTarget.form!.requestSubmit();
            }
          }}
        />
        <button
          type="button"
          class="listen"
          id="preview"
          title="Hear your text or selection"
          aria-label="Hear your text or selection"
          disabled={locked()}
          data-playing={stateOf(preview)}
          aria-pressed={stateOf(preview) && "true"}
          onClick={() => {
            const { value, selectionStart, selectionEnd } = view.text;
            const phrase = value.slice(selectionStart, selectionEnd) || value;
            void play(preview, language(), phrase.trim());
          }}
        />
        <button
          type="button"
          id="mic"
          ref={(element) => (view.mic = element)}
          aria-label="Record a message"
          title="Record a message"
          disabled={locked()}
          onClick={startRecording}
        >
          <Icon name="mic" />
        </button>
        <button
          type="button"
          id="call"
          ref={(element) => (view.call = element)}
          class="flex items-center gap-2"
          aria-label="Call Lingua"
          title="Start a live voice lesson"
          disabled={locked()}
          onPointerEnter={() => void loadCalls().catch(() => {})}
          onFocus={() => void loadCalls().catch(() => {})}
          onClick={() => void callLingua()}
        >
          <i class="ball" aria-hidden="true" />
          <span>Call</span>
        </button>
        <button id="send" aria-label="Send message" disabled={locked()}>
          <Icon name="send" />
        </button>
      </div>
      <Letters />
    </div>
  );
}

function RecordingBar() {
  let canvas!: HTMLCanvasElement;
  let choice!: HTMLSelectElement;
  let session: ReturnType<typeof record> | undefined;
  const [state, setState] = createSignal("Starting…");
  const [time, setTime] = createSignal("");
  const options = () => {
    const key = language();
    const list: [string, string][] = [["en", "English"]];
    if (collectionOf(key) === "Natural") list.unshift(["auto", "Auto"]);
    if (key === "latin") list.push(["la", languages.latin.name]);
    if (key === "farsi") list.push(["fa", languages.farsi.name]);
    return list;
  };
  onSettled(() => {
    session = record(
      { canvas, spoken: () => choice.value, state: setState, time: setTime },
      finishRecording,
    );
    return () => session?.cancel();
  });
  const sendable = () => state() === "Listening" || state() === "Ready";
  return (
    <div id="recording">
      <div class="flex items-center gap-2">
        <button type="button" id="cancel" aria-label="Cancel recording" onClick={() => session?.cancel()}>
          <Icon name="close" />
        </button>
        <canvas id="wave" aria-hidden="true" ref={canvas} hidden={state() !== "Listening"} />
        <span id="record-state" role="status" class={{ "sr-only": state() === "Listening" }}>
          {state()}
        </span>
        <time id="duration">{time()}</time>
        <select id="spoken" aria-label="Transcription language" ref={choice} disabled={state() === "Preparing…"}>
          <For each={options()}>{([value, label]) => <option value={value}>{label}</option>}</For>
        </select>
        <button
          type="button"
          id="send-voice"
          aria-label="Send voice message"
          title="Send voice message"
          disabled={!sendable()}
          onClick={() => session?.send()}
        >
          <Icon name="send" />
        </button>
      </div>
    </div>
  );
}

export function Composer() {
  // Let the lesson scroll behind the floating composer, with enough room at
  // the end to clear playback controls, special characters and long drafts.
  onSettled(() => {
    const { composer, thread } = view;
    const resized = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
      if (!height) return;
      const atEnd = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 2;
      thread.parentElement!.style.setProperty("--composer-height", height + "px");
      if (atEnd) thread.scrollTop = thread.scrollHeight;
    });
    resized.observe(composer);
    return () => resized.disconnect();
  });
  createEffect(menu, (menu) => {
    if (menu === "playback") document.getElementById("speaker")?.focus({ preventScroll: true });
  });
  return (
    <section id="composer" ref={(element) => (view.composer = element)}>
      <Reader />
      <p id="status" role="status">
        {status().text}
        <Show when={status().retry}>
          {(retry) => (
            <>
              {" "}
              <button type="button" onClick={() => retry()()}>
                Retry voice message
              </button>
            </>
          )}
        </Show>
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Typing />
        <Show when={recording()}>
          <RecordingBar />
        </Show>
      </form>
      <PlaybackSettings />
    </section>
  );
}
