# Editing board actions

Open [board.blend](./board.blend) in Blender 4.3 or 5.2. The file contains an original two-bone IK mannequin and deck for blocking. Select **Board rider** in Pose Mode and switch actions in the Action Editor. The runtime applies these offsets to each rider's proportions, board orientation and hand contacts.

| Action | Playback | Motion |
| --- | --- | --- |
| Lip | 0.70 seconds after a rebound | Compress, extend, overshoot and settle |
| Pop | First 0.50 seconds of flight | Throw the arms up and then tuck |
| Land | 0.60 seconds from touchdown | Absorb the impact and recover, scaled by landing strength |
| Nose, Tail | Scrubbed by reach input | Shift the hips along the deck, twist and counterbalance |
| Kick | Scrubbed by board rotation progress | Flick the leading ankle and sweep the arms apart |
| Shove | 0.67 seconds of flat board spin | Scoop the tail, turn the shoulders back and catch with the front foot |
| Tre | 0.70 seconds of combined spin and roll | Flick the front ankle, lift the back knee and counterbalance with the rear arm |

Edit the blue controls. Hips and Hand.R (front) and Hand.L (rear) use local Y for height and local Z for travel toward the nose. Chest X and Y control lean and turn. Foot.R Y controls the flick and Foot.L Y controls the scoop. Keep the first frame neutral and return to neutral at the end of one-shot actions. Nose and Tail hold the final pose and play backwards on release.

During a release the [board transform](../src/sim/kickflip.ts) spins the deck about its centre. The rider follows the original stance frame and lifts both feet to clear the rails. The Blender actions share this normalized time so moving a key changes the pose without changing the simulated flight or landing.

Save the file and run the exporter from the repository root. Only the baked TypeScript curves ship to the browser. The game build needs no Blender installation.

```sh
blender -b --python-exit-code 1 --python libraries/engine/animation/export.py
pnpm --filter @haffi/engine check
```

The exporter also runs with Python 3.11 and the Blender 4.3 `bpy` module. It samples each F-curve at the scene frame rate. The generic [blendClip](../src/animation.ts) function interpolates those samples and sums offsets in named channels. Other games can supply their own channels and choose between elapsed time and normalized progress. [Board stance](../src/rider/ride.ts) applies the controls before the final hand and foot constraints.

## Kayak

Open [paddle.blend](./paddle.blend) in Blender 4.3 to adjust the Stroke, Reverse or Brace action. The paddle empty drives the shaft centre and its custom properties drive torso rotation, lean and blade angles. The runtime mirrors the stroke for the opposite side and solves the arms to both grips.

From the repository root, export the edited curves and check the grip and roll tests.

```sh
blender -b --python-exit-code 1 --python libraries/engine/animation/paddle.py
pnpm --filter @haffi/games check
```

Keep the editable scene and [baked tracks](../../../apps/games/src/kayak/actions.ts) together. The optional `-- --create` argument rebuilds the scene from the script and overwrites manual edits.

## Full-body motions

Snowboarding uses whole clips instead of offsets. [retarget.ts](./retarget.ts) takes them from [Booca All Sports](https://github.com/marcohildebrandmh-ops/booca-all-sports), fits them to this skeleton and writes one small file. Clone that repository somewhere outside this one (1.5 GB), then run from the repository root:

```sh
node --experimental-strip-types libraries/engine/animation/retarget.ts <booca-all-sports>/app/a
```

The table at the top of the script lists which seconds of which clip become which move. [motion.ts](../src/rider/motion.ts) plays them: `Motions.sample` gives a pose, `mixFigures` blends two, `mirrorFigure` turns a regular rider into a goofy one, and `strapIn` puts a pose on a rider of any size with both ankles in the bindings. Joints, hips and the board are measured against the line of travel, for a rider 1 m tall.

- **Licence.** The motions are CC BY 4.0. Every game that ships them has to show "Motions and muscle data: Booca All Sports, booca.org, CC BY 4.0" and say that they were changed. The name and logo are not licensed.
- **Source.** The snowboard clips were keyed by hand, not captured, so judge each one by eye. About 170 others come from the CMU motion capture database, which asks for its own credit. Each clip names its source in its JSON file.
- **Other sports.** The script expects a clip with a snowboard in it. Paddle board, surf and kayak clips need their own board, boat or paddle read in its place.
