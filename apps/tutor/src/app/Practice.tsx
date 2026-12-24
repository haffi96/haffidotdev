import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { phrases, practiceSeconds, practiceTarget, type Expression } from "../practice";
import { lesson, locked, markInteracted } from "./lesson";
import { play, stateOf, stop, type Source } from "./playback";
import { record } from "./recorder";
import { Dialog, Icon } from "./ui";

const [target, setTarget] = createSignal<Expression>();
export function TryPhrase(props: { phrase: string; labelPhrase?: boolean }) {
  const expression = () => practiceTarget(props.phrase);
  return (
    <Show when={expression()}>
      <button
        type="button"
        class="try-phrase"
        disabled={locked()}
        aria-label={"Try saying " + expression()}
        onClick={() => {
          markInteracted();
          stop();
          setTarget(expression());
        }}
      >
        <Icon name="mic" /> {props.labelPhrase ? "Try “" + expression() + "”" : "Try saying it"}
      </button>
    </Show>
  );
}

export function Practice() {
  let dialog!: HTMLDialogElement;
  let canvas!: HTMLCanvasElement;
  let session: ReturnType<typeof record> | undefined;
  let check: AbortController | undefined;
  const source: Source = { kind: "phrase" };
  const [stage, setStage] = createSignal("");
  const [time, setTime] = createSignal("0:00");
  const [feedback, setFeedback] = createSignal("");
  const canSend = () => stage() === "Listening" || stage() === "Ready";

  function close() {
    if (!dialog.open) return;
    check?.abort();
    check = undefined;
    session?.cancel();
    session = undefined;
    stop();
    setStage("");
    setFeedback("");
    setTarget(undefined);
    dialog.close();
  }

  createEffect(target, (phrase) => {
    if (phrase && !dialog.open) dialog.showModal();
  });
  createEffect(lesson, close);
  onSettled(() => {
    window.addEventListener("pagehide", close);
    return () => window.removeEventListener("pagehide", close);
  });

  async function match(audio: Blob, phrase: Expression) {
    const controller = new AbortController();
    check = controller;
    setStage("Checking…");
    try {
      const response = await fetch("/practice/chakobsa", {
        method: "POST",
        headers: { "X-Lingua-Expression": phrase },
        body: audio,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]),
      });
      if (controller.signal.aborted) return;
      if (response.status === 429) return setFeedback("Too many attempts. Try again in a minute.");
      if (!response.ok) throw Error("Practice unavailable");
      const { matched } = await response.json();
      if (!controller.signal.aborted)
        setFeedback(matched ? "I recognized “" + phrase + "”." : "I couldn’t match that. Listen and try again.");
    } catch {
      if (!controller.signal.aborted) setFeedback("Couldn’t check this recording. Please try again.");
    } finally {
      if (check === controller) {
        check = undefined;
        setStage("");
      }
    }
  }

  function start() {
    const phrase = target();
    if (!phrase || session || check || stage()) return;
    stop();
    setFeedback("");
    setTime("0:00");
    session = record(
      { canvas, spoken: () => "chakobsa", state: setStage, time: setTime },
      (take, error) => {
        session = undefined;
        if (take) return void match(take.audio, phrase);
        setStage("");
        setFeedback(error ?? "");
      },
      practiceSeconds,
    );
  }

  return (
    <Dialog
      id="practice"
      class="sheet"
      title="practice-title"
      hint="practice-hint"
      ref={(element) => (dialog = element)}
      onDismiss={close}
    >
      <button class="dismiss" aria-label="Close practice" onClick={close}><Icon name="close" /></button>
      <h2 id="practice-title">Speak Chakobsa</h2>
      <p id="practice-hint">
        Listen, then record up to {practiceSeconds} seconds. Check sends your clip to Lingua for
        experimental phrase matching. It won’t be saved or graded.
      </p>
      <div class="flex gap-2">
        <select
          aria-label="Practice phrase"
          disabled={!!stage()}
          value={target() ?? ""}
          onChange={(event) => {
            stop();
            setFeedback("");
            setTarget(practiceTarget(event.currentTarget.value));
          }}
        >
          <For each={phrases}>{(phrase) => <option value={phrase}>{phrase}</option>}</For>
        </select>
        <button
          class="listen"
          aria-label="Listen to the practice phrase"
          data-playing={stateOf(source)}
          disabled={!!stage()}
          onClick={() => {
            const phrase = target();
            if (phrase) void play(source, "chakobsa", phrase);
          }}
        />
      </div>
      <div class="practice-result" role="status">
        <span>{stage() === "Listening" ? "Listening " + time() : stage() || feedback()}</span>
        <canvas aria-hidden="true" hidden={stage() !== "Listening"} ref={canvas} />
      </div>
      <div class="flex items-center justify-end gap-3">
        <button onClick={close}>{stage() ? "Cancel" : "Done"}</button>
        <button
          class="practice-action"
          disabled={!!stage() && !canSend()}
          onClick={() => canSend() ? session?.send() : start()}
        >
          <Icon name={canSend() ? "tick" : "mic"} />
          {canSend() ? "Check" : stage() || (feedback() ? "Record again" : "Record")}
        </button>
      </div>
    </Dialog>
  );
}
