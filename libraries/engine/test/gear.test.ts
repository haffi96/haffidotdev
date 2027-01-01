import assert from "node:assert/strict";
import { test } from "node:test";
import { CAST, RIDER_IDS } from "../src/rider/cast.ts";
import { availableGear, BOARDS, DEFAULT_GEAR, GEAR_UNLOCKS, OUTFITS, palette, unlocked } from "../src/rider/gear.ts";
import { standOnBoard } from "../src/rider/ride.ts";
import { jointIndex, Pose, skeletonFor } from "../src/rider/skeleton.ts";

test("restore only unlocked gear, independently for each slot", () => {
  assert.deepEqual(GEAR_UNLOCKS.map(g => [g.name, g.level]), [["Reef", 2], ["Horizon", 3], ["Solstice", 4], ["Nightfall", 5]]);
  const gear = { board: "solstice", outfit: "horizon" };
  assert.deepEqual(availableGear(gear, 1), DEFAULT_GEAR);
  assert.deepEqual(availableGear(gear, 3), { ...DEFAULT_GEAR, outfit: "horizon" });
  assert.deepEqual(availableGear(gear, 4), gear);
  assert.deepEqual(availableGear({ board: "reef", outfit: 9 }, 5), { ...DEFAULT_GEAR, board: "reef" });
  for (const invalid of [null, undefined, true, "constructor", [], { board: "__proto__" }]) {
    assert.deepEqual(availableGear(invalid, 5), DEFAULT_GEAR);
  }
  const helmets = [{ id: "basic", name: "Basic", level: 1 }, { id: "pro", name: "Pro", level: 2 }] as const;
  assert.equal(unlocked(helmets, "pro", 1).id, "basic");
  assert.equal(unlocked(helmets, "pro", 2).id, "pro");
});

test("every rider accepts every outfit and board without changing their base appearance", () => {
  assert.deepEqual(Object.keys(CAST), RIDER_IDS);
  for (const id of RIDER_IDS) {
    const rider = CAST[id];
    assert.equal(id, rider.id);
    const palettes = new Set<string>();
    for (const { id: board } of BOARDS) {
      for (const { id: outfit } of OUTFITS) {
        const colours = palette(rider, { board, outfit });
        assert.ok(Object.values(colours).flat().every(c => c >= 0 && c <= 1));
        palettes.add(JSON.stringify(colours));
      }
    }
    assert.equal(palettes.size, BOARDS.length * OUTFITS.length);
    assert.deepEqual(palette(rider, DEFAULT_GEAR).main, rider.colors.main);
  }
});

test("styles change compression and balance on the same rig without sliding the feet", () => {
  const skeleton = skeletonFor(CAST.woman.build);
  const poses = RIDER_IDS.map(id => {
    const pose = new Pose(skeleton, CAST[id].style);
    standOnBoard(pose, {
      board: [0, 0, 0], boardRotation: [0, 0, 0, 1], up: [0, 1, 0], side: 1,
      crouch: 0.35, lean: 0.8, look: [0, 1, 10], trail: undefined, time: 0,
    });
    return pose;
  });
  for (const joint of ["footL", "footR", "handL", "handR", "hips"]) {
    const positions = poses.map(p => p.position[jointIndex(joint)]!);
    const unique = new Set(positions.map(p => p.map(x => x.toFixed(2)).join(",")));
    assert.equal(unique.size, joint.startsWith("foot") ? 1 : RIDER_IDS.length, joint);
  }
});
