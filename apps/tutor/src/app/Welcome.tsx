import { createEffect, For, onSettled } from "solid-js";
import { language, locked, setDraft, subject } from "./lesson";
import { play, stateOf, type Source } from "./playback";
import { placeOrb, turnPlanet } from "./orb";
import { view } from "./view";

// The orb as a horizon, with the language's own letters in orbit.
export function Planet() {
  let place!: HTMLDivElement;
  onSettled(() => placeOrb(place));
  createEffect(language, () => turnPlanet(), { defer: true });
  const letters = () => {
    const own = subject().letters.split(" ");
    return Array.from({ length: Math.max(1, Math.round(30 / own.length)) }, () => own).flat();
  };
  return (
    <div class="planet" aria-hidden="true">
      <div class="letters">
        <For each={letters()} keyed={false}>
          {(letter, i) => (
            <span style={{ transform: `rotate(${(i * 360) / letters().length}deg)` }}>
              <b>{letter()}</b>
            </span>
          )}
        </For>
      </div>
      <div class="ball-place" ref={place} />
    </div>
  );
}

export function Welcome() {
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
