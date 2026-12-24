import { onSettled, Show } from "solid-js";
import { callLingua, language, locked, setDraft, subject } from "./lesson";
import { play, stateOf, type Source } from "./playback";
import { placeOrb } from "./orb";
import { TryPhrase } from "./Practice";
import { Landscape } from "./ui";
import { view } from "./view";

export function Welcome() {
  let sun!: HTMLDivElement;
  onSettled(() => placeOrb(sun));
  const greeting: Source = { kind: "phrase" };
  function suggest(prompt: string) {
    setDraft(prompt);
    view.text.focus();
  }
  const starter = () => {
    const current = subject();
    return "conversation" in current ? current.conversation : "Say hello";
  };
  const scenario = () => {
    const current = subject();
    return "scenario" in current
      ? current.scenario
      : "Teach me to introduce myself in " + current.name + ". Let's practise together.";
  };
  return (
    <div id="welcome" class="text-center">
      <div class="scene">
        <div class="sun" ref={sun} title="Call Lingua" onClick={() => void callLingua()} />
        <Landscape language={language()} />
      </div>
      <h1 id="greeting" dir="auto" lang={subject().tag}>
        {subject().greeting}
      </h1>
      <div id="meaning">
        {subject().meaning}
        <button
          id="listen"
          class="listen"
          title="Listen"
          aria-label={"Hear " + subject().greeting}
          disabled={locked()}
          data-playing={stateOf(greeting)}
          aria-pressed={stateOf(greeting) && "true"}
          onClick={() => void play(greeting, language(), subject().greeting)}
        />
      </div>
      <div id="ideas" class="flex justify-center flex-wrap">
        <Show when={language() === "chakobsa"}>
          <TryPhrase phrase={subject().greeting} />
        </Show>
        <button disabled={locked()} onClick={() => suggest(scenario())}>
          {starter()}
        </button>
        <button
          disabled={locked()}
          onClick={() =>
            suggest(subject().passage + "\nGive me one hint and let me try translating this passage.")
          }
        >
          {subject().reading}
        </button>
        <button
          disabled={locked()}
          onClick={() =>
            suggest("Quiz me on three beginner words, one at a time. Give me a hint if I get stuck.")
          }
        >
          Quiz me
        </button>
      </div>
    </div>
  );
}
