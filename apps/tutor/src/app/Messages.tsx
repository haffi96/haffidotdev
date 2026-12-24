import { Errored, For } from "solid-js";
import { languages, type Language } from "../languages";
import { replyParts, speechRanges } from "../voices";
import { locked, messages, streamingText, type ShownMessage } from "./lesson";
import { playClips, playing, speaker, stateOf, type Source } from "./playback";
import { TryPhrase } from "./Practice";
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
function reply(message: string, language: Language, reading: Source) {
  const parts = replyParts(message, language);
  const examples = language === "chakobsa"
    ? [...new Set(parts.filter((part) => part.example).map((part) => part.phrase))]
    : [];
  const spans = parts.map((): HTMLElement[] => []);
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
      {examples.map((phrase) => <TryPhrase phrase={phrase} labelPhrase={examples.length > 1} />)}
    </>
  );
}

// Lightly clean «…» markers while streaming so raw guillemets don't flash before
// the finalized interactive buttons and reading guides render.
function previewStreaming(raw: string) {
  return raw.replace(/[«»]/g, "");
}

function Article(props: { message: ShownMessage }) {
  const reading: Source = { kind: "reading" };
  const isReading = () => Boolean(stateOf(reading));
  const { role, text, voice, pending, session, language, streaming } = props.message;
  return (
    <article class={[role, { streaming: !!streaming, reading: isReading() }]}>
      <span class="sr-only">{role === "user" ? "You" : "Lingua"}</span>
      {/* A player or highlighting error must never hide a delivered message. */}
      <Errored fallback={<p dir="auto">{[voice?.transcript, text].filter(Boolean).join("\n")}</p>}>
        <>
          {voice && <VoiceNote note={voice} session={session} pending={pending} />}
          {role === "assistant" ? (
            streaming ? (
              <p dir="auto">{previewStreaming(streamingText())}</p>
            ) : (
              reply(text, language, reading)
            )
          ) : (
            text && <p dir="auto">{text}</p>
          )}
        </>
      </Errored>
    </article>
  );
}

export function Messages() {
  const isStreaming = () => messages().some((message) => message.streaming);
  return (
    <div id="messages" role="log" aria-live="polite" aria-busy={isStreaming() ? "true" : undefined}>
      <For each={messages()}>{(message) => <Article message={message} />}</For>
    </div>
  );
}
