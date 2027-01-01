import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyCareer, levelFor, restore, update } from "../src/progress.ts";

test("stars persist across sports, thresholds and duplicate results", () => {
  const c = emptyCareer();
  for (const metric of ["surf", "kayak", "snow"]) {
    const goals = [{ id: metric, title: metric, objective: "Finish", metric, target: 2 }];
    update(c, {add:{[metric]:1}}, goals);
    assert.equal(update(c, {add:{[metric]:1}}, goals).earned.length, 1);
    assert.equal(update(c, {best:{[metric]:1}}, goals).changed, false);
    assert.equal(c.records[metric], 2);
  }
  assert.deepEqual(restore(JSON.stringify(c)), c);
  assert.equal(levelFor(c.stars.length), 3);
  assert.equal(levelFor(31), 5);
});
test("recover a broken save without granting duplicate rewards", () => {
  assert.deepEqual(restore("oops"), emptyCareer());
  assert.deepEqual(restore('{"records":{"a":-1,"b":2,"c":"4"},"stars":["a","a",3]}'), {records:{b:2},stars:["a"]});
});
