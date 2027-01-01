import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyCareer } from "@haffi/engine/progress";
import { SurfLog } from "../src/surf/career.ts";
import { EMPTY_SCORE } from "../src/surf/score.ts";

test("progress follows real catches and stays separate by break", () => {
  const c = emptyCareer();
  for (const spot of ["bay", "point", "outer"] as const) {
    const log = new SurfLog(spot);
    const event = { type:"ocean", frame: { caught: 1, paddling:false, turning:false, ready:false, height:6, distance:0 } } as const;
    log.record(event, c);
    log.record(event, c);
    assert.equal(log.session.records["surf.catches"], 1);
  }
  assert.deepEqual(c.stars, ["surf.paddle", "surf.explore"]);
  assert.equal(c.records["surf.catches"], 3);
});
test("session totals count each bank once across rides and preserve personal records", () => {
  const c = emptyCareer();
  const log = new SurfLog("outer");
  for (const total of [800,800,1700,1700,0,110]) log.record({type:"score", score:{...EMPTY_SCORE,total}}, c);
  assert.equal(log.session.records["surf.points"], 1810);
  assert.equal(c.records["surf.outer.score"], 1700);
  assert.deepEqual(c.stars, ["surf.big"]);
  const next = new SurfLog("outer");
  next.record({type:"move",move:{type:"barrel", name:"Barrel",seconds:4}}, c);
  assert.deepEqual(c.stars, ["surf.big","surf.deep"]);
  assert.equal(next.session.records["surf.points"], undefined);
});
