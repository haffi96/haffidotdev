import { landscape } from "./landscape";
import { language, locked, setDraft, subject } from "./lesson";
import { play, stateOf, type Source } from "./playback";
import { Icon } from "./ui";
import { view } from "./view";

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
      <svg
        class="landscape"
        aria-hidden="true"
        viewBox="0 0 400 164"
        fill="none"
        stroke="currentColor"
        stroke-width="1.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        innerHTML={landscape}
      />
      <h1 id="greeting" dir="auto" lang={subject().tag}>
        {subject().greeting}
      </h1>
      <div id="meaning">{subject().meaning}</div>
      <button
        id="listen"
        class="listen"
        disabled={locked()}
        data-playing={stateOf(greeting)}
        aria-pressed={stateOf(greeting) && "true"}
        onClick={() => void play(greeting, language(), subject().greeting)}
      >
        Listen
      </button>
      <p id="intro">{subject().introduction}</p>
      <div id="ideas" class="flex justify-center flex-wrap gap-2">
        <button disabled={locked()} onClick={() => suggest(scenario())}>
          <Icon name="chat" /> <span>{starter()}</span>
        </button>
        <button
          disabled={locked()}
          onClick={() =>
            suggest(subject().passage + "\nGive me one hint and let me try translating this passage.")
          }
        >
          <Icon name="book" /> <span>{subject().reading}</span>
        </button>
        <button
          disabled={locked()}
          onClick={() =>
            suggest("Quiz me on three beginner words, one at a time. Give me a hint if I get stuck.")
          }
        >
          <Icon name="quiz" /> Quiz me
        </button>
      </div>
    </div>
  );
}
