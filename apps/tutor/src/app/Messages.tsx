import { Errored, For } from "solid-js";
import { languages, type Language } from "../languages";
import { replyParts, speechRanges } from "../voices";
import { locked, messages, type ShownMessage } from "./lesson";
import { playClips, playing, speaker, stateOf, type Source } from "./playback";
import { VoiceNote } from "./VoiceNote";

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

function guide(text: string) {
  return (
    <span
      class={["reading-guide", { verse: text.includes("\n") }]}
      dir="ltr"
      title="Pronunciation guide"
    >
      {text}
    </span>
  );
}

// Messages never change once shown, so a reply is laid out once from plain values.
// Word highlighting updates these spans directly while audio plays.
function reply(message: string, language: Language) {
  const parts = replyParts(message, language);
  const spans = parts.map((): HTMLElement[] => []);
  const reading: Source = { kind: "reading" };
  function clips(index = 0, offset = 0, single = false) {
    return speechRanges(single ? parts.slice(0, index + 1) : parts, index, offset, speaker()).map(
      ({ phrase, example, part, start }) => ({
        phrase,
        example,
        words: spans[part]!.filter((word) => {
          const position = Number(word.dataset.offset);
          return position >= start && position < start + phrase.length;
        }),
      }),
    );
  }
  const words = (phrase: string, part: number) =>
    Array.from(segmenter.segment(phrase), ({ segment, index, isWordLike }) =>
      isWordLike ? (
        <span data-part={String(part)} data-offset={String(index)} ref={(word) => spans[part]!.push(word)}>
          {segment}
        </span>
      ) : (
        segment
      ),
    );
  function example(phrase: string, index: number) {
    const source: Source = { kind: "example" };
    return (
      <button
        type="button"
        class={["example listen", { passage: phrase.includes("\n") }]}
        lang={languages[language].tag}
        dir="auto"
        aria-label={"Hear " + phrase}
        disabled={locked()}
        data-playing={stateOf(source)}
        aria-pressed={stateOf(source) && "true"}
        onClick={() => void playClips(source, clips(index, 0, true), speaker(), language)}
      >
        {words(phrase, index)}
      </button>
    );
  }
  const content = parts.map((part, index) => {
    if (part.silent) return guide(part.phrase);
    return [
      part.example ? example(part.phrase, index) : words(part.phrase, index),
      part.reading ? [" ", guide(part.reading)] : "",
    ];
  });
  // Capture word taps before the example button can start a standalone clip.
  function jump(event: MouseEvent) {
    if (playing()?.source !== reading || !window.getSelection()?.isCollapsed) return;
    const { target } = event;
    if (!(target instanceof HTMLElement) || !target.dataset.part) return;
    event.stopPropagation();
    const rest = clips(Number(target.dataset.part), Number(target.dataset.offset));
    void playClips(reading, rest, speaker(), language, target);
  }
  return (
    <>
      <p dir="auto" ref={(body) => body.addEventListener("click", jump, true)}>
        {content}
      </p>
      <button
        type="button"
        class="listen read-aloud"
        title="Read the reply with Lingua’s cloud voice"
        hidden={!parts.some((part) => !part.silent && /\p{L}|\p{N}/u.test(part.phrase))}
        disabled={locked()}
        data-playing={stateOf(reading)}
        aria-pressed={stateOf(reading) && "true"}
        onClick={() => void playClips(reading, clips(), speaker(), language)}
      >
        {stateOf(reading) ? "Stop reading" : "Read aloud"}
      </button>
    </>
  );
}

function content({ role, text, voice, pending, session, language }: ShownMessage) {
  return (
    <>
      {voice && <VoiceNote note={voice} session={session} pending={pending} />}
      {role === "assistant" ? reply(text, language) : text && <p dir="auto">{text}</p>}
    </>
  );
}

export function Messages() {
  return (
    <div id="messages" role="log" aria-live="polite">
      <For each={messages()}>
        {(message) => (
          <article class={message.role}>
            <span class="sr-only">{message.role === "user" ? "You" : "Lingua"}</span>
            {/* A player or highlighting error must never hide a delivered message. */}
            <Errored
              fallback={
                <p dir="auto">{[message.voice?.transcript, message.text].filter(Boolean).join("\n")}</p>
              }
            >
              {content(message)}
            </Errored>
          </article>
        )}
      </For>
    </div>
  );
}
