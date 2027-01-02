# Games

Sports games that run in the browser on phones and desktops. Open `/surf`, `/kayak` or `/snow` from the hub. The plan is in [PLAN.md](./PLAN.md) and the engine is in [`libraries/engine`](../../libraries/engine).

```sh
pnpm --filter @haffi/games dev      # http://localhost:5173, open /surf, /kayak or /snow
pnpm --filter @haffi/games check    # types and game tests
pnpm deploy:games                   # manual production deploy from the repo root
```

WebGPU only works on `https://` pages and `localhost`, so test phones against the deployed site. Add `?stats` to `/surf` to open the performance panel; **Copy report** copies the numbers and the browser version.

## Deployments

Changes to `apps/games`, `libraries/engine`, `libraries/shared` or the shared Games build action trigger both workflows. Each workflow also runs when its own file changes.

- [Preview games](../../.github/workflows/preview-games.yml) deploys same-repository PRs to `https://games-pr-<N>.preview.haffi.dev/surf`. It verifies /surf, /kayak and /snow and checks the deployed bundles over HTTPS before updating the PR comment. The preview environment has no production routes. [Cloudflare cleanup](../../.github/workflows/cloudflare-cleanup.yml) removes the preview Worker and domain when the PR closes.
- [Deploy games](../../.github/workflows/deploy-games.yml) publishes `main` to [games.haffi.dev](https://games.haffi.dev/surf). You can also run the workflow manually against `main`.

Both workflows use the existing `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` repository secrets. The [build action](../../.github/actions/build-games/action.yml) checks the game and workspace dependencies and bundles the site. CI needs neither Blender nor a GPU.

## First person

Every game can be played through the rider's eyes. Press C, or use the view button, to change seat. All three games remember the choice. Surf replays also have a **Rider's eyes** angle.

`FirstPerson` in `@haffi/engine/rider/eyes` turns a posed rider into a steady view: it follows the body closely and the head loosely, limits how fast the view may turn and keeps the horizon nearly level. Each game's `eyes.ts` chooses where to look and when to leave the head, as in a fall on the snow. The head is left out of the picture but keeps its shadow. Poses may differ in first person to keep the hands in view, but never the physics, scores or recordings. `test/body.ts` skins the real models to check that the lens never cuts into the rider.

## Kayak

Open `/kayak` for the Cascade Gorge time trial. Cross 13 gates along 480 m of river. Three ledges drop 2, 3 and 4.4 metres. The clock includes two seconds per missed gate and three per capsize. Each challenge earns a star towards the same career used by Surf.

| Move | Touch | Keyboard |
|---|---|---|
| Paddle straight | Hold both blades | ↑ or W |
| Turn right | Left blade | ← or A |
| Turn left | Right blade | → or D |
| Backpaddle | Brake | ↓ or S |
| Roll or recover | Roll or Recover | Space |
| Change view | View button | C |
| Pause | Pause | Escape |

Choose a rider with the arrows. The selection carries between games. At the finish, replay the run or race again. The fastest full recording, ranked including penalties, stays in IndexedDB on this device. Turn on Ghost to race it. Replays store up to ten minutes at 30 samples per second. A longer descent still earns progress.

The river, gate layout, camera, sound mix and 120 Hz simulation live in `src/kayak`. The current field, equipment renderer, two-bone reach, clip sampling, progress and replay storage live in the shared engine. Water, banks and hull physics all follow `course.ts`, so moving a gate, ledge or boulder there moves it everywhere. The [animation guide](../../libraries/engine/animation/README.md) explains how to edit the paddle strokes in Blender.

## Snowboard

Open `/snow` to ride the Ravenhorn: 900 m, 15 gates and seven jumps. Points come from tricks (more for spins, held grabs and both together), 150 for each gate and 40 for each second under 1:15. Landing off line halves a trick. Catching an edge or a tree costs about two seconds.

| Move | Touch | Keyboard |
|---|---|---|
| Carve | Drag left, right | ← →, or A D |
| Tuck, brake | Drag up, down | ↑ ↓, or W S |
| Jump | Hold Jump to crouch, let go at the lip | Hold Space, let go at the lip |
| Spin | Drag left, right in the air | ← → in the air |
| Method, indy | Drag up, down in the air | ↑ ↓ in the air |
| Change view | View button | C |
| Pause | Pause | Escape |

Let go of a spin and the board settles on the nearest half turn. Landing backwards rides on in switch, and spins from switch are worth a fifth more.

`src/snow/piste.ts` is the shape of the run. Physics, drawing, trees, gates and the camera all ask it, so moving a jump there moves it everywhere. `physics.ts` steps 120 times a second and depends on nothing but the keys, so replays and the ghost store only what was held and when, under 100 kB a run. A stored run is ridden again before it is used, and dropped if it no longer ends the same way. Raise the name in `tape.ts` after changing the mountain or the handling.

`rider.ts` picks and mixes full-body clips by what the board is doing, and then fits legs to bindings and hands to grabs. The snow surface with its grooves, and the snow in the air, are in `@haffi/engine/snow`. The riders' winter clothes are [built in Blender](../../libraries/engine/people/README.md).

**Credit.** Motions and muscle data: [Booca All Sports](https://github.com/marcohildebrandmh-ops/booca-all-sports), [booca.org](https://booca.org), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: cut, and [fitted to these riders](../../libraries/engine/animation/README.md#full-body-motions). The licence asks for this line wherever the motions ship. **How to play** shows it in the game.

## Scenery

Every game draws its land with `@haffi/engine/world/landscape`. Rocks, trees, ferns and palms come from one Blender script, and the results in `public/scenery` are committed, so neither the site build nor CI needs Blender. Cliffs are stacks of blocks that share their joints, and the shader breaks their faces into smaller planes. To change them, edit the script and run it with Blender 5.2 or later. It takes about ten seconds:

```sh
blender -b --factory-startup --python-exit-code 1 --python libraries/engine/scenery/nature.py
```

`src/kayak/gorge.ts` shapes the canyon. `src/snow/mountain.ts` shapes the mountain. `src/surf/coast.ts` shapes an 1800 m shore behind each surf break, which repeats as the wave runs down the line.

## Recording

`pnpm shoot` draws real frames on this machine's GPU. Give a shot `seconds` to record a 60 fps video, which needs ffmpeg. These show most of each game:

```sh
pnpm shoot shots '[{"name":"gorge","kayak":{"from":32},"time":0,"seconds":15,"width":2560,"height":1440}]'
pnpm shoot shots '[{"name":"snow","snow":{"from":8},"time":0,"seconds":15,"width":2560,"height":1440}]'
pnpm shoot shots '[{"name":"ride","time":1.5,"seconds":15,"width":2560,"height":1440,"ride":{"ocean":true,"camera":"chase","script":[[1.35,0,-1],[3.45,0,0,1],[3.95,-1,0],[4.55,0.75,0],[6.45,0.05,-1],[6.75,0,1],[8.05,0.9,0.75],[9,-1,0.4],[9.7,0.45,1],[11.15,1,0,1],[13.13,0,0],[13.655,1,0,1],[16.3,0,0],[17,-0.5,0]]}}]'
```

For moving gameplay measurements, replace `"seconds":15` in either example with `"runFrames":900`. This advances the same controls at 60 Hz, keeps up to two submissions in flight and saves only the last frame. The reported fps is uncapped offscreen throughput, including simulation, excluding loading, display and encoding. GPU mean and p95 use completed timestamp queries when supported. Run one capture at a time.

To measure GPU time, give a still `"frames":90`. A single frame, or a video, leaves the GPU idling at low clocks and reads several times too slow. Set `SHOOT_TIMEOUT` in milliseconds for long videos.

## Surf breaks and controls

The arrows beside the break name cycle between Emerald Bay (6 m), Glass Point (7.5 m) and Outer Reef (9.5 m). The selection is saved on the device. Each break uses its own height, peel speed, curl and lighting from `src/surf/location.ts`.

**Paddle out** starts in open water. Paddle in any direction and let waves pass until one looks good. The meter shows the expected breaking height and distance to the approaching crest. Hold Catch when the meter turns gold to turn shoreward, accelerate and stand. Release once upright. The wave takes its size from the section you caught. Paddle back or wipe out to look for another wave at the same break. Each wave starts a fresh ride score.

**Quick ride** starts directly on a breaking wave. Hold right to run across the flats, carve left to rejoin the wave, or hold up to race along the shoulder.

| | Keyboard | Touch |
|---|---|---|
| Paddle freely | Arrows or WASD | Drag in any direction |
| Catch the next swell | Hold Space | Hold Catch |
| Leave a ride | P | Paddle back |
| Climb, drop | Left, right | Drag left, right |
| Slow down into the barrel, speed up | Down, up | Drag down, up |
| Jump | Hold left and Space, let go in the air | Drag left and hold Jump, let go in the air |
| Heelflip or double kickflip | Tap Space while rising, holding up or down respectively | Drag up or down and tap Jump while rising |
| Spin, flip | Left and right, up and down in the air | Drag in the air |
| Grab, which also spins faster | Hold Space in the air | Hold Jump in the air |
| Nose reach or tail tweak | Hold Space and spin left or right | Hold Jump and drag left or right |
| Kickflip | Release the controls after takeoff, then tap Space on the way up | Lift both fingers, then tap Jump while rising |
| 360 Shove-it, Tre flip | After takeoff, release Space and tap it again while steering left or right respectively | Release Jump, then tap it while dragging left or right respectively |
| Change camera | C | Camera button |
| Toggle sound | M or speaker button | Speaker button |

The first Quick ride teaches the basics (`src/surf/coach.ts`). "How to play" on the start screen lists them and starts the lessons again.

Hold the climb and the jump together for a third of a second and the jump will happen, even if you let go early. The rider first gets ahead of the lip by themselves, then goes up. Keys still held from the climb do not start a trick for the first third of a second.

Climb without Jump to feel the rider compress, rebound and drive down the upper face. For a combination in the air, tap for a kickflip, then steer into a spin. Named moves appear after a successful landing.

Let go of everything to line up for the landing. Landing sideways, tilted or still turning ends in a fall.

### Scoring

Link turns, barrel exits and landed airs within four seconds. Each new move name in a chain increases the multiplier on the whole chain and refreshes the timer. Repeats give half points and leave the timer running. The clock pauses during a jump. A chain banks at ×5 or when time runs out. A fall loses the active chain and ends the ride. The best banked ride total stays on this device. One named combination per chain earns another 100 base points. Link a barrel exit to an air for Barrel launch, a lip rebound to an air for Springboard or an air to a bottom turn for Touchdown.

## Riders

The four riders start from open (CC0) MakeHuman bodies and skin photographs. Blender shapes them, drapes their clothes and grows their hair offline, and the results in `public/people` are committed. Names, colours and riding styles are in `libraries/engine/src/rider/cast.ts`. The [people guide](../../libraries/engine/people/README.md) covers bodies, faces, clothes and hair.

## Motion, sound and water

The [Blender source and export guide](../../libraries/engine/animation/README.md) covers eight editable actions. The browser samples baked controls and solves for contact with the moving board and wave. Surf owns input timing, scoring, camera framing and the mix. Future games can import the following modules independently from `@haffi/engine`.

| Module | Reuse |
| --- | --- |
| `surface/swell` | Track moving crests in world space and sample height and slope for floating objects |
| `rider/ride` | Paddle prone and rise into a live riding pose on either rider |
| `animation` | Blend scalar tracks using elapsed seconds or normalized input |
| `sim/spring` | Follow a target with a damped spring and apply velocity impulses |
| `sim/kickflip` | Spin or flip a deck around its centre, lift the feet and catch the board |
| `combo` | Track distinct moves, apply a multiplier, bank points or drop a chain |
| `audio/sound` | Start an audio session from a user gesture, layer filtered loops and trigger short bursts |
| `gpu/particles.wgsl` | Move spray or debris through wind with drag and stretch fast particles along their velocity |
| `water/optics.wgsl` | Estimate the refracted path and wavelength-dependent light loss through water |

The wake is kept in the coordinates the sea had when it was flat (`Trail` in `rider/wake`), so its foam climbs the face with the water it was whipped into. Kayak uses the same ripple map on its river.

The chase camera eases around turns and follows part of an aerial rotation, with a maximum bank of about six degrees. Reduced motion disables the extra swing, bounce and bank. The camera and sound share the same measure of enclosure under the lip.

Sound starts on **Paddle out** and the speaker button saves its setting locally. The worker sends ride measurements to the page, where Web Audio synthesizes the effects. No sound files are downloaded.

## Pictures without a screen

`pnpm shoot <folder> '<json array of shots>'` draws frames in headless Chrome and prints GPU times. See `ShotOptions` in `src/play/messages.ts`: a shot can show a fixed view of the wave, a rider on a turntable, or a moment in a scripted ride. Use `"ride":{"camera":"first"}`, `"kayak":{"first":true}` or `"snow":{"first":true}` for the view from the rider's eyes. Set `DIST` to build into another folder, so that several can run at once. `--parity` checks that the CPU and GPU agree on the wave's shape.

```sh
pnpm shoot shots '[{"name":"barrel","breakName":"outer","width":1280,"height":720,"time":7,"rider":"man","ride":{"camera":"chase","script":[[7,0,-1]]}}]'
```

Headless Chrome on Linux cannot show WebGPU on the page itself, so check `/surf` in a normal browser.

## Hub, progress and offline play

Open `/` to pick a break, or link directly to `/surf?break=point`, `/surf?break=bay` or `/surf?break=outer`. Surf log displays challenges, achievements, personal records and the last session until a new session or reload. Every goal awards one star. Levels start at 0, 1, 3, 6 and 10 stars. The engine's `progress` module handles cumulative and best results across games. Each game supplies namespaced metrics and stable goal IDs. Progress stays in local storage on the current origin. Preview and production have separate saves.

**Install** on the hub offers home screen installation and an optional offline download. The latter caches the complete production build on this device, including all riders. Close all Games windows between versions. A new cache activates only after its download finishes and the old version is no longer open. Offline play still requires WebGPU. To test, use `pnpm --filter @haffi/games build` then `pnpm --filter @haffi/games exec vite preview`. The development server does not register a service worker.


## Gear, replays and clips

Open **Gear** for Mara, Sol, Kai or Inés. Drag the preview to turn the rider and board together, or tap to see the other side. Switch between Rider, Board and Outfit to change the kit. Their proportions, hair, stance, reach and turn posture differ. They use the same physics and scoring. Level 2 unlocks the Reef board, 3 the Horizon outfit, 4 the Solstice board and 5 the Nightfall outfit. The selected rider and gear persist locally.

End a ride of at least two seconds to see **Replay** at that break. The best ride is ranked by banked score, then barrel time and duration. IndexedDB keeps up to the last 60 seconds per break, sampled at up to 30 Hz. When persistent storage is unavailable, replays last for the visit. A ghost rides the matching section of a new wave when **Ghost on rides** is enabled. On a long recording it appears when you reach the saved portion.

Choose Director for automatic cuts, or Chase, Ahead, Shore or Crane. Tap the picture to hide controls, scrub the timeline, or select 1×, 0.5× or 0.25×. **Record clip** captures up to ten seconds of playback from the playhead, with game audio if enabled. Browsers with canvas recording can export MP4 or WebM. Share the file using the device share sheet where supported, or download it. No microphone or server upload is involved.

Reuse `@haffi/engine/replay` for bounded numeric snapshots with quaternion interpolation, `replayStore` for per-course records and `clip` for browser capture. The engine also exposes gear selection rules in `rider/gear`, timing summaries in `gpu/benchmark` and adaptive resolution in `gpu/resolution`. The surf camera director and wave placement live in the game.

## Phone testing

Open `/surf?stats` for detail controls before a ride. Tap the frame rate during play or afterwards and choose **Copy report**. The report includes setup time after the page script starts, frame rate, CPU time, internal scale and GPU time when supported. Compare the opening and latest minute after ten minutes of play. Time while hidden is excluded.

### Surf launch validation

- Start a fresh **Quick ride**. The first lesson asks you to slow down until the curl passes over you. On the performance panel, **First barrel** measures active time from the start of the session to first entry, including retries. The lesson requires a continuous 1.2 seconds under the lip. Time an uncoached new player separately from the simulated inputs in `test/coach.test.ts`.
- At ten minutes the panel marks the sample complete. Compare both fps and internal resolution scale. A steady frame rate with falling resolution can conceal a slowdown. **Copy report** includes both windows, the time to first barrel and whether the ten-minute mark was reached.
- Run `pnpm shoot /tmp/surf-check '[]' --poses --parity` from this app to render silhouettes for Paddle, Pop-up, Carve and Landing. Each sheet uses the live mesh and shadow pipeline, with rows for Mara, Sol, Kai and Inés and columns from the nose, left, tail and right. Look for separated hands, planted feet on landing and readable outlines.
- On the target phone, install Games, save for offline play, close all tabs, disconnect and relaunch. Enter a break, switch rider and start a ride. Reconnect, finish a ride, record a replay clip, then check both cancellation and completion in the native share sheet. Desktop file export alone cannot validate the phone's share sheet.
