import { controls as input } from "../src/kayak/input.ts";
import { clock, scoreRun } from "../src/kayak/trial.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { center, current, drops, gates, halfWidth, height, LENGTH, rocks } from "../src/kayak/course.ts";
import { Kayak, type KayakInput } from "../src/kayak/physics.ts";

const drift = { left: false, right: false, back: false, roll: false };
const paddle = { ...drift, left: true, right: true };
const travel = (input: KayakInput, time: number) => {
  const boat = new Kayak();
  boat.step(time, input);
  return boat.frame();
};

test("water accelerates at the drops, reverses behind boulders and leaves each gate navigable", () => {
  for (const { z, length } of drops) {
    assert.ok(current(center(z), z)[2] > 6);
    assert.ok(height(center(z), z) - height(center(z + length), z + length) > 1);
  }
  for (const rock of rocks) {
    assert.ok(current(rock.x, rock.z + rock.radius * 2)[2] < 0);
  }
  for (const gate of gates) {
    assert.ok(Math.abs(gate.x - center(gate.z)) + gate.halfWidth < halfWidth(gate.z));
    for (const rock of rocks) {
      assert.ok(Math.abs(gate.z - rock.z) > rock.radius + 1.4);
    }
  }
});

test("a single blade turns away from the catch, alternating strokes track straight, backpaddling brakes", () => {
  const l = travel({ ...drift, left: true }, 3);
  const r = travel({ ...drift, right: true }, 3);
  const both = travel(paddle, 3);
  const idle = travel(drift, 3);
  const back = travel({ ...drift, back: true }, 3);
  assert.ok(l.position[0] < -1.5 && r.position[0] > 1.5);
  assert.ok(Math.abs(both.position[0]) < 0.2);
  assert.ok(both.position[2] > idle.position[2] && idle.position[2] > back.position[2]);
  assert.ok(back.back);
});

test("both thumbs alternate a single paddle, including a late tap during recovery", () => {
  const boat = new Kayak();
  boat.step(0.1, paddle);
  const first = boat.frame();
  assert.ok(first.left > 0 && first.right < 0);
  boat.step(0.6, paddle);
  assert.ok(boat.frame().right > 0 && boat.frame().left < 0);
  boat.step(0.3, drift);
  boat.step(0.05, { ...drift, left: true });
  boat.step(0.3, drift);
  assert.ok(boat.frame().left > 0 && boat.frame().right < 0);
  boat.step(1, drift);
  assert.equal(boat.frame().left, -1);
  assert.equal(boat.frame().right, -1);
  assert.ok(first.position[2] < 1);
  first.rotation[3] = 42;
  assert.ok(boat.frame().rotation[3] <= 1);
});

test("a voluntary roll crosses upside down once, righting without a penalty even if held", () => {
  const boat = new Kayak();
  const roll = { ...drift, roll: true };
  boat.step(0.62, roll);
  assert.ok(Math.abs(boat.frame().bank) > 3);
  assert.ok(boat.frame().rolling && !boat.frame().capsized);
  boat.step(1.6, roll);
  assert.ok(!boat.frame().rolling && !boat.frame().capsized);
  assert.ok(Math.abs(boat.frame().bank) < 0.1);
  assert.equal(boat.frame().penalty, 0);
});

test("a heavy impact inverts the boat, counts once and needs a recovery stroke", () => {
  const boat = new Kayak();
  for (let i = 0; i < 60 * 60 && !boat.frame().capsized; i++) boat.step(1 / 60, paddle);
  boat.step(1, paddle);
  const hit = boat.frame();
  assert.equal(hit.hits, 1);
  assert.equal(hit.capsizes, 1);
  assert.ok(hit.capsized && Math.abs(hit.bank) === Math.PI);
  assert.equal(hit.penalty, (hit.nextGate - hit.passed) * 2 + 3);
  boat.step(1 / 60, { ...drift, roll: true });
  boat.step(0.9, paddle);
  assert.ok(!boat.frame().capsized && !boat.frame().rolling);
  assert.ok(Math.abs(boat.frame().bank) < 0.25);
});

test("a clean line clears all gates in a minute or so and gives the same result at 30 and 120 Hz", () => {
  const run = (hz: number) => {
    const boat = new Kayak();
    let last = 0, velocity = 0, air = 0;
    // Choose the next line at 30 Hz and hold that input across display frames.
    for (let i = 0; i < 30 * 90; i++) {
      const frame = boat.frame();
      const [x, y, z] = frame.position;
      if (frame.finished) break;
      const offset = x - center(z);
      assert.ok(Math.abs(offset) < halfWidth(z));
      if (frame.airborne) air++;
      assert.ok(y - height(x, z, frame.elapsed) > -0.55);
      velocity += 0.24 * ((offset - last) * 30 - velocity);
      last = offset;
      const gate = gates[frame.nextGate];
      const goal = gate ? gate.x - center(gate.z) : 0;
      const error = goal - offset - velocity * 1.1;
      const input = { ...drift, left: error < 1.5, right: error > -1.5 };
      for (let j = 0; j < hz / 30; j++) boat.step(1 / hz, input);
    }
    const finish = boat.frame();
    assert.ok(air > 0 && finish.finished && finish.position[2] >= LENGTH);
    assert.equal(finish.passed, gates.length);
    assert.equal(finish.penalty, 0);
    assert.equal(finish.hits, 0);
    assert.ok(finish.elapsed > 60 && finish.elapsed < 90);
    boat.step(2, paddle);
    assert.deepEqual(boat.frame(), finish);
    return finish;
  };
  assert.deepEqual(run(30), run(120));
});

test("a fast finish includes penalties, rewards each goal once and keeps surf progress", () => {
  const career = { stars: ["surf.shade"], records: { "surf.airs": 3 } };
  const frame = new Kayak().frame();
  assert.deepEqual(scoreRun(career, frame), []);
  frame.finished = true;
  frame.elapsed = 74;
  frame.passed = gates.length - 1;
  frame.penalty = 2;
  assert.deepEqual(scoreRun(career, frame).map(g => g.id), ["kayak.finish"]);
  frame.passed++;
  frame.penalty = 0;
  assert.deepEqual(scoreRun(career, frame).map(g => g.id), ["kayak.clean", "kayak.fast"]);
  assert.deepEqual(scoreRun(career, frame), []);
  assert.deepEqual(career.stars, ["surf.shade", "kayak.finish", "kayak.clean", "kayak.fast"]);
  assert.equal(career.records["surf.airs"], 3);
  assert.equal(clock(59.999), "1:00.00");
  assert.equal(clock(74.14), "1:14.14");
});

test("independent blade pointers survive keyboard overlap and release in either order", () => {
  const states: KayakInput[] = [];
  const controls = input(s => states.push(s));
  const target = { setPointerCapture() {} };
  controls.pointer(target, 1, "left");
  controls.pointer(target, 2, "right");
  assert.deepEqual(states.at(-1), paddle);
  controls.release(1);
  assert.deepEqual(states.at(-1), { ...drift, right: true });
  controls.key({ type: "keydown", code: "ArrowUp", preventDefault() {} } as KeyboardEvent);
  controls.release(2);
  assert.deepEqual(states.at(-1), paddle);
  controls.clear();
  assert.deepEqual(states.at(-1), drift);
});

test("capture line enters reverse flow, clears the big drop and finishes clean", async () => {
  const { raceLine } = await import("../src/play/raceLine.ts");
  const input = raceLine(true);
  const boat = new Kayak();
  let eddy = false, plunge = false;
  for (let i = 0; i < 90 * 60; i++) {
    const state = boat.frame();
    const [x, , z] = state.position;
    if (z > 329 && z < 336 && current(x,z)[2] < 0) eddy = true;
    if (z > 352 && z < 361 && state.airborne) plunge = true;
    if (state.finished) break;
    boat.step(1 / 60, input(state));
  }
  const result = boat.frame();
  assert.ok(eddy && plunge && result.finished);
  assert.equal(result.passed, gates.length);
  assert.equal(result.hits, 0);
});
