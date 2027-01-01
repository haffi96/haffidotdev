import assert from "node:assert/strict";
import { test } from "node:test";
import { Combo } from "../src/combo.ts";

test("repeating a move adds half without extending the chain", () => {
  const combo = new Combo(4, 3);
  combo.add("first", 100);
  combo.advance(3);
  combo.add("first", 100);
  assert.equal(combo.pending, 150);
  assert.equal(combo.remaining, 0.25);
  combo.add("second", 50);
  assert.equal(combo.pending, 400);
  assert.equal(combo.remaining, 1);
  combo.add("third", 50);
  combo.add("fourth", 50);
  assert.equal(combo.multiplier, 3);
  assert.equal(combo.bank(), 900);
  assert.equal(combo.total, 900);
  combo.add("first", 50);
  assert.equal(combo.pending, 50);
  combo.drop();
  assert.equal(combo.total, 900);
  assert.equal(combo.count, 0);
});

test("the same timer banks once at 30, 60 and 240 Hz", () => {
  for (const hz of [30, 60, 240]) {
    const combo = new Combo(4, 5);
    combo.add("move", 200);
    for (let i = 1; i < 4 * hz; i++) assert.equal(combo.advance(1 / hz), 0);
    assert.equal(combo.advance(1 / hz), 200);
    assert.equal(combo.advance(4), 0);
    assert.equal(combo.total, 200);
    assert.equal(combo.pending, 0);
  }
});
