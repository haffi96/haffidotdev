import assert from "node:assert/strict";
import { test } from "node:test";
import { STEP } from "@haffi/engine/sim/board";
import { Coach, type Cue } from "../src/surf/coach.ts";
import { BREAKS, waveFor, type BreakName } from "../src/surf/location.ts";
import { Moves } from "../src/surf/moves.ts";
import { HANDS_OFF, Surfer, type Controls } from "../src/surf/surfer.ts";

function lesson(name: BreakName) {
  const wave = waveFor(name);
  wave.setTime(20);
  const surfer = new Surfer(wave);
  const coach = new Coach();
  let moves = new Moves();
  const restart = () => {
    surfer.restart();
    moves = new Moves();
  };
  restart();
  const step = (controls: Controls) => {
    wave.setTime(wave.time + STEP);
    surfer.step(STEP, controls);
    return coach.watch(surfer, controls, moves.watch(surfer, STEP), STEP);
  };
  return { surfer, restart, step };
}

// Read the card twice a second. The player sees only the latest cue, never the board or wave.
function follow(cue: Cue, pace: number): Controls {
  assert.equal(cue.lesson, "barrel");
  switch (cue.at) {
    case "try":
    case "wrongWay":
    case "retry":
    case "slowing": return { ...HANDS_OFF, pace };
    case "inside":
    case "wipeout":
    case "done": return HANDS_OFF;
  }
}

for (const name of BREAKS) {
  for (const [input, pace] of [["keyboard", -1], ["partial drag", -0.65]] as const) {
    test(`${name} novice reaches the barrel in the first six seconds with ${input}`, () => {
      const { surfer, step } = lesson(name);
      let controls = HANDS_OFF;
      const cues: Cue[] = [];
      for (let i = 0; i < 6 / STEP; i++) {
        if (i && i % (0.5 / STEP) === 0) controls = follow(cues.at(-1)!, pace);
        const cue = step(controls);
        assert.equal(surfer.lost, undefined);
        if (!cue) continue;
        cues.push(cue);
        assert.equal(cue.lesson, "barrel");
        if (cue.at === "inside") assert.equal(surfer.covered, true);
        if (cue.at === "done") break;
      }
      assert.deepEqual(cues.map(c => "at" in c && c.at), ["try", "slowing", "inside", "done"]);
      assert.equal(controls, HANDS_OFF);
      assert.ok(surfer.barrel >= 1.2);
    });
  }
}

test("corrects a wrong direction and restarts the hold after a wipeout", () => {
  const { surfer, restart, step } = lesson("bay");
  const wrong = step({ ...HANDS_OFF, pace: 1 });
  assert.deepEqual(wrong, { lesson: "barrel", at: "wrongWay" });
  const down = follow(wrong, -1);
  assert.deepEqual(step(down), { lesson: "barrel", at: "slowing" });
  for (let i = 0; i < 6 / STEP && surfer.barrel < 0.8; i++) step(down);
  assert.ok(surfer.barrel >= 0.8);
  surfer.board.fall("lip");
  assert.deepEqual(step(HANDS_OFF), { lesson: "barrel", at: "wipeout" });
  assert.equal(step(HANDS_OFF), undefined);
  restart();
  assert.deepEqual(step(HANDS_OFF), { lesson: "barrel", at: "try" });
  for (let i = 0; i < 6 / STEP; i++) {
    const cue = step(down);
    if (cue?.lesson === "barrel" && cue.at === "done") {
      assert.ok(surfer.barrel >= 1.2);
      return;
    }
  }
  assert.fail("did not finish after remounting");
});

test("slipping out early prompts another try and requires a full ride inside", () => {
  const { surfer, step } = lesson("point");
  // A short initial hold just catches the edge of the curl at Glass Point.
  let controls = { ...HANDS_OFF, pace: -1 };
  let beforeRetry = 0;
  for (let i = 0; i < 12 / STEP; i++) {
    if (i === 0.8 / STEP) controls = HANDS_OFF;
    const cue = step(controls);
    if (cue?.lesson !== "barrel") continue;
    if (cue.at === "retry") {
      beforeRetry = surfer.barrel;
      controls = follow(cue, -1);
    }
    if (cue.at === "inside") controls = HANDS_OFF;
    if (cue.at === "done") {
      assert.ok(beforeRetry > 0);
      assert.ok(surfer.barrel - beforeRetry >= 1.2);
      return;
    }
  }
  assert.fail("did not finish after slipping out");
});
