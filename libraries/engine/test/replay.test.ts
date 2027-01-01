import test from "node:test";
import assert from "node:assert/strict";
import { Recorder, readTake } from "../src/replay.ts";

test("replay ring keeps chronological order and copies only retained frames", () => {
  const tape = new Recorder(1, 2, 2);
  for (let i = 0; i <= 7; i++) tape.sample(i / 2)![0] = i;
  const take = tape.finish()!;
  assert.deepEqual([...take.frames], [1.5, 3, 2, 4, 2.5, 5, 3, 6, 3.5, 7]);
  assert.equal(take.start, 1.5);
  assert.equal(take.duration, 2);
  tape.clear();
  tape.sample(0)![0] = 99;
  assert.equal(tape.finish(), undefined);
  const out = new Float32Array(1);
  for (const [at, value] of [[-1, 3], [0.75, 4.5], [2, 7], [3, 7]] as const) {
    readTake(take, at, out);
    assert.equal(out[0], value);
  }
});

test("seek blends using real sample times and handles antipodal rotations", () => {
  const tape = new Recorder(5, 1, 30);
  tape.sample(0)!.set([10, 0, 0, 0, 1]);
  assert.equal(tape.sample(0.01), undefined);
  tape.sample(0.2)!.set([20, 0, 0, 0, -1]);
  tape.sample(0.4)!.set([24, 0, 0, -1, 0]);
  const out = new Float32Array(5);
  readTake(tape.finish()!, 0.1, out, [1]);
  assert.deepEqual([...out], [15, 0, 0, 0, 1]);
  readTake(tape.finish()!, 0.3, out, [1]);
  assert.equal(out[0], 22);
  assert.ok(Math.abs(out[4]! + Math.SQRT1_2) < 1e-6);
});
