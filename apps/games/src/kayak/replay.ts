import { clamp, lerp } from "@haffi/engine/math";
import { Recorder, readTake, type Take } from "@haffi/engine/replay";
import { replayStore } from "@haffi/engine/replayStore";
import { RIDER_IDS, type RiderId } from "@haffi/engine/rider/cast";
import { Kayak, type KayakFrame } from "./physics.ts";

/** The clock includes penalties. Playback uses only the time on the river. */
export type Run = { rider: RiderId; time: number; take: Take };

const HZ = 30, LIMIT = 600;
const ROTATION = 3, SPEED = 7, INDEX = 8, BANK = 9, LEFT = 10, RIGHT = 11, FLAGS = 12;
const NEXT = 13, PASSED = 14, HITS = 15, CAPSIZES = 16, PENALTY = 17, WIDTH = 18;
const BACK = 1, CAPSIZED = 2, ROLLING = 4, AIR = 8;

function write(row: Float32Array, index: number, s: KayakFrame) {
  row.set(s.position);
  row.set(s.rotation, ROTATION);
  row[SPEED] = s.speed;
  row[INDEX] = index;
  row[BANK] = s.bank;
  row[LEFT] = s.left;
  row[RIGHT] = s.right;
  row[FLAGS] = (s.back ? BACK : 0) | (s.capsized ? CAPSIZED : 0) | (s.rolling ? ROLLING : 0) | (s.airborne ? AIR : 0);
  row[NEXT] = s.nextGate;
  row[PASSED] = s.passed;
  row[HITS] = s.hits;
  row[CAPSIZES] = s.capsizes;
  row[PENALTY] = s.penalty;
}

export class RaceTape {
  #recorder = new Recorder(WIDTH, LIMIT + 1, HZ);
  #index = 0;

  sample(s: KayakFrame) {
    if (s.finished || s.elapsed > LIMIT) return;
    if (!this.#index && s.elapsed > 0) this.sample(new Kayak().frame());
    const row = this.#recorder.sample(s.elapsed);
    if (row) write(row, this.#index++, s);
  }

  finish(rider: RiderId, s: KayakFrame): Run | undefined {
    // A truncated recording cannot race a new start.
    if (!this.#index || !s.finished || s.elapsed <= 0 || s.elapsed > LIMIT) return;
    // Reserve a final slot even when the line falls in the same 30 Hz
    // interval as the previous sample. Restore the exact crossing time.
    const last = this.#recorder.sample(s.elapsed + 1 / HZ);
    if (!last) return;
    write(last, this.#index++, s);
    const take = this.#recorder.finish()!;
    take.frames[take.frames.length - take.stride] = s.elapsed;
    take.duration = s.elapsed;
    return { rider, take, time: s.elapsed + s.penalty };
  }
}

const tau = Math.PI * 2;
const rotations = [ROTATION];
const scratch = new Float32Array(WIDTH);

export function readRun(run: Run, elapsed: number): KayakFrame {
  const { take } = run;
  const { frames, stride, duration } = take;
  const time = clamp(elapsed, 0, duration);
  const row = scratch;
  // The last timestamp in the interleaved tape has float32 precision,
  // while the race clock (and the requested playhead) use doubles.
  if (time === duration) row.set(frames.subarray(frames.length - stride + 1));
  else readTake(take, time, row, rotations);

  // Interpolating a sample number gives the two enclosing rows and the
  // fraction between them, even when the display skipped a frame.
  const index = Math.min(Math.floor(row[INDEX]!), frames.length / stride - 2);
  const mix = clamp(row[INDEX]! - index, 0, 1);
  const a = index * stride + 1;
  const b = a + stride;
  const nearest = mix < 0.5 ? a : b;
  const flags = frames[nearest + FLAGS]!;
  const angle = frames[a + BANK]!;
  const end = frames[b + BANK]!;
  let bank = lerp(angle, end + tau * Math.round((angle - end) / tau), mix);
  if (!(flags & (CAPSIZED | ROLLING))) bank -= tau * Math.round(bank / tau);

  // Both sides share a neutral pose at phase 0/1. Cross it as the blade
  // changes instead of interpolating through the -1 (idle) marker.
  const from = Math.max(frames[a + LEFT]!, frames[a + RIGHT]!);
  const to = Math.max(frames[b + LEFT]!, frames[b + RIGHT]!);
  const wraps = from - to > 0.5 && to >= 0;
  const phase = lerp(Math.max(0, from), to < 0 ? (from > 0.8 ? 1 : from) : to + Number(wraps), mix);
  let blade = nearest;
  if (wraps) blade = phase < 1 ? a : b;
  else if (from < 0 && mix > 0) blade = b;
  else if (to < 0 && mix < 1) blade = a;

  return {
    position: [row[0]!, row[1]!, row[2]!],
    rotation: [row[3]!, row[4]!, row[5]!, row[6]!],
    bank, speed: row[SPEED]!,
    left: frames[blade + LEFT]! < 0 ? -1 : phase % 1,
    right: frames[blade + RIGHT]! < 0 ? -1 : phase % 1,
    back: !!(frames[blade + FLAGS]! & BACK),
    capsized: !!(flags & CAPSIZED), rolling: !!(flags & ROLLING), airborne: !!(flags & AIR),
    nextGate: frames[nearest + NEXT]!, passed: frames[nearest + PASSED]!,
    hits: frames[nearest + HITS]!, capsizes: frames[nearest + CAPSIZES]!, penalty: frames[nearest + PENALTY]!,
    elapsed: time, finished: time >= duration,
  };
}

// Raise the number whenever the course or handling changes, or old ghosts would paddle through rocks that have moved.
export const archive = replayStore<Run>("kayak-v2", run =>
  RIDER_IDS.includes(run?.rider) && run.take?.stride === WIDTH + 1 &&
  run.take.frames instanceof Float32Array && run.take.frames.length >= 2 * run.take.stride &&
  run.take.frames.length % run.take.stride === 0 && run.take.start === 0 &&
  run.take.duration > 0 && run.take.duration <= LIMIT && Number.isFinite(run.time) && run.time >= run.take.duration,
  (run, best) => run.time < best.time,
);
