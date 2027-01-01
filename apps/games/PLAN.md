# Browser sports games: plan

Goal: a family of sports games that run in the browser on phones and desktops, look like a studio made them, and share one engine and one cast of characters. Surfing comes first, then kayaking and paddle boarding, then a snowboarding game to prove the engine works away from water.

Status, 1 January 2027. The Surf launch build includes all four riders, unlockable kits, three breaks, the surf log, achievements, replays, ghosts and the installable hub. The Kayak preview includes Cascade Gorge, time trials, shared stars and ghost racing. Surf has silhouette sheets and a barrel-first tutorial. Uncoached first-time play and physical phone checks remain open. [Testing and controls](./README.md)

## What we are aiming for

| Reference | What makes it work | What we need to beat |
|---|---|---|
| [Big wave surfing](https://x.com/Leo_Elory/status/2135137966590984366) | A wave that towers over the rider, low sun behind it, turquoise light through the lip, heavy spray, painted-looking clouds and cliffs | The rider is tiny on screen, no frame I sampled shows a ride inside the barrel, and from behind the lip turns into a flat white slab |
| [Snowbody](https://x.com/maxleiter/status/2135110195638628677) | The rider fills the frame, carves leave real trails, several distinct places, and your body is the controller | It is one sport, with no shared engine behind it |
| [Downhill skateboarding](https://x.com/Adidotdev/status/2135388444490903605) | The rider fills a third to half of the frame from a low, close camera, in golden light, with almost no interface; a hand on the ground in slides sells the speed | It is one sport and one rider |

Both look painted rather than photographic. We will do the same, on purpose: strong shapes, warm light and rich colour hold up at the lower resolutions phones need. Photorealism does not.

**What "triple A" means here.** We cannot match a big studio on amount of content. We can match it on how good a small amount looks and feels. Each game launches with one or two superb locations, not ten average ones.

## Main decisions

1. **WebGPU only, with our own renderer.** No Three.js or Babylon, and no WebGL version.
   - Nearly every pixel is water, spray, sky or rider, all with custom shaders, so a general engine saves us little.
   - Owning the renderer lets us avoid creating garbage every frame, a [reported cause of stutter](https://discourse.threejs.org/t/the-dawn-of-inadequacy/95624) in browser WebGPU apps.
   - [About 87% of global browser usage supports WebGPU](https://caniuse.com/webgpu). That includes iOS 26 and later. [Chrome on Android](https://github.com/gpuweb/gpuweb/wiki/Implementation-Status) needs Android 12 or later and a supported GPU. Everyone else gets a clear message and a gameplay video.
   - The cost: we write and maintain our own shadows, model loading and post-processing.
2. **TypeScript for game code, WGSL for the GPU.** These games have a handful of moving bodies, not thousands. Rust/WebAssembly comes in only if profiling shows a need.
3. **One cast across every game.** The person you surf as is the person you kayak and snowboard as. They are built from scratch, in code.
4. **One site for all games: `games.haffi.dev`.** A hub page, then `/surf`, `/kayak`, `/paddle` and so on. Each game loads only its own code. Characters, settings, progress and cached engine files are shared. A game that does not use this engine can live there too.
5. **We write our own physics.** Boards and hulls on moving water are the heart of these games, and general physics libraries do not cover them.

## The cast

The characters are what make separate games feel like one family, so they get the same care as the water.

**Look.** Stylised adults with realistic movement: slightly long limbs, strong hands and feet, clear silhouettes, simple faces with expressive eyes and brows. Every rider must be recognisable from their outline alone at the size they appear on a phone. We are not chasing realistic skin and faces; that is where characters built from scratch look wrong.

**So far.** Mara, Sol, Kai and Inés share the skeleton and every movement. They live in `libraries/engine/src/rider/cast.ts`: build, face, hair, outfit and colours.

**Launch cast.** Four riders, with different builds, hair, colours and ways of moving: one loose, one precise, one powerful, one reckless. Each has an outfit per sport (boardshorts or wetsuit, buoyancy vest and helmet, snow jacket and goggles) and one signature item that stays with them everywhere. Players can change colours and gear.

**How they are built**, all from code in this repo:

1. **Body recipe.** About a hundred numbers (height, shoulder width, limb thickness, muscle, posture) describe each person. A new rider is a new recipe, not a new model.
2. **Sculpt.** The recipe becomes a smooth solid made from blended muscle and bone shapes, the same family of technique Bloodshot uses for its models.
3. **Animation-ready mesh.** Raw sculpts bend badly at elbows and knees. We design one clean mesh by hand, with rings of edges around each joint, and wrap it onto every sculpt. All riders therefore share one skeleton, one set of movements and one clothing system. *Changed in M0:* instead of one hand-designed mesh, every sculpt becomes an even, fine mesh that is then thinned out where the shape allows, and dual quaternions keep the joints from collapsing. It bends well enough in every pose tested, and riders can differ more in shape. One skeleton and one set of movements still serve everyone. *Changed again:* the riders now start from open MakeHuman bodies instead of sculpts, on the same skeleton. See the [people guide](../../libraries/engine/people/README.md).
4. **Joint fixes.** We also sculpt bent elbows, knees, hips and shoulders, and store the difference, so joints keep their volume when they fold.
5. **Face and hair.** A separate head mesh with about a dozen expressions (effort, joy, fear, focus), blinking, and eyes that look where the rider is going. *Changed in M1:* hair, brows and lashes are combed strand by strand at build time (about 4,000 per rider) over a smooth cap, and drawn as ribbons that turn to the camera.
6. **Clothes and surface.** Clothes grow outwards from the body shape, with sculpted folds. Loose parts such as hems, straps and hair move with simple springs. Skin and fabric go darker and shinier when wet.

Size now: about 33,000 triangles plus the hair, and 1.4 MB per rider. A lighter version for distance is not built.

**How they move.** Physics moves the board; the rider reacts. Feet and hands stay locked to the gear, hips lead, the head looks ahead, and arms fight for balance. A small library of key poses sets the style, and each rider's personality shifts timing and posture. For tricks, we can record you on a webcam to get reference timing, using the same body tracking planned for camera controls.

**Is this realistic?** Yes for bodies, clothes and movement. Faces and hands are the risk. Bloodshot is a useful warning: its code-built character, Kite, is a robot-like figure made of rigid panels, while its human mannequin starts from an existing Mixamo mesh. Our answer is a stylised design, faces that are simple on purpose, and an early test (see M0). Models are stored as standard glTF files, so one could still be replaced by hand-made work without changing any game code.

## The idea everything rests on

Water physics runs on the CPU. Water drawing runs on the GPU. Reading results back from the GPU arrives frames late, which would make the board float above the wave or sink into it.

So every surface is split in two:

- **Shape you can feel** (the big wave, the swell, the river current). Defined by maths or baked data that the CPU and GPU both evaluate. Automated tests check that they agree.
- **Detail you can only see** (ripples, foam, wakes, spray). GPU only. It never affects physics.

Every sport talks to its surface through the same question: *"I am at this point; where is the nearest surface, which way does it face, how fast is it moving, and what is it made of?"* Asking for the **nearest surface**, not the height below, is what lets a surfer ride inside a barrel, where there is water overhead too. Snow, sand and tarmac can answer the same question.

## How we get the graphics

Good looks come mainly from light, shape and restraint, not from expensive effects.

| Element | How |
|---|---|
| Light | One strong low sun plus matching sky light. Each location is lit like a film shot, with its own colour grade. |
| Water | Colour comes from depth, foam and sun angle. Because we define the wave by maths, we know its thickness at every point, so sunlight glowing through the lip is almost free. |
| Reflections | Sky and cliffs come from a small pre-drawn image. Desktop adds real reflections of nearby objects. |
| Spray and foam | Foam is painted onto the water and carried by its flow. Spray is GPU particles lit by the sun, drawn at half resolution on phones, with a hard limit on overlap. |
| Rider | Soft wrapped light on skin, a bright rim from the sun, a crisp shadow map fitted tightly around the rider, wetness. |
| Painted finish | Brush strokes live in the textures and surface detail, fixed to the world. They do not swim across the screen like a filter. |
| World | Layered cliffs, coast and clouds, detailed only where the camera can go. |
| Final image | Bloom, colour grade, light motion blur, and sharpening up from a lower internal resolution. |

**Cinematics.** Every camera behaves like a real one, with focal length, focus and shutter. A shot is a function of time, so any moment can be scrubbed, paused or drawn again exactly. That gives us location fly-ins, slow-motion barrels, a replay director that picks angles for big moments, and shareable clips.

**How I keep the quality honest.** For each location I first set target frames, using the reference clips and photographs. Then I render the same camera position after each change, compare, and fix the weakest thing in the picture. You judge the result on your phone.

## What we take from Blood and Bloodshot

[Blood](https://github.com/anomalyco/blood) is a programming language. [Bloodshot](https://github.com/anomalyco/bloodshot) is a film studio written in it. Bloodshot renders films offline, frame by frame, so it cannot run our games. Its ideas and algorithms are very useful, though, and both projects are MIT licensed, so we can port code if we keep their notice.

| Use | From Bloodshot |
|---|---|
| Sculpting solids in code and turning them into meshes | `src/geometry/sdf` |
| Skeletons, foot planting, ballistic flight, skinned glTF export | `src/character` |
| River flow over a riverbed, rapids and foam transport | `src/sim/river` |
| Wakes and small travelling waves | `src/sim/fluid` |
| Physical cameras, crane moves, framing a subject | `src/scene/camera`, camera guide |
| Acting: intent first, weight needs support, eyes lead the head | acting guide |

**We do not write the games in Blood.** It can compile to WebAssembly, but it calls itself early pre-alpha with no backward compatibility before 1.0, and our graphics code runs in WGSL whatever language surrounds it. We can revisit this for heavy build-time work once it settles.

## Engine pieces

One package, `libraries/engine`, imported as `@haffi/engine/<part>`.

| Part | What it does |
|---|---|
| `gpu` | Device setup, frame passes, reused buffers and bindings, shaders compiled during loading, GPU timing, dynamic resolution |
| `sim` | Fixed steps of 1/240 second; craft physics; seeded randomness |
| `surface` | The nearest-surface contract, with versions for ocean swell, breaking wave, river and snow |
| `water` | Water shading, foam, wakes, spray, underwater view |
| `world` | Sky, clouds, sun, fog, terrain, vegetation, time of day |
| `rider` | The cast: body recipes, one skeleton for all sports, pose blending, feet and hands locked to the gear, balance, falls, expressions, loose cloth and hair |
| `input` | Touch, tilt, keyboard, gamepad and later camera, all turned into the same signals: lean, crouch, stroke, grab |
| `camera` | Chase, barrel, cinematic and replay cameras with real lens behaviour |
| `audio` | Wind, water and board sounds generated from speed and position, plus music layers |
| `sport` | One typed format for defining a sport, plus scoring, tricks, challenges and ghosts |

Every sport is described in the same format, roughly like this:

```ts
export default defineSport({
  id: "surf",
  surface: breakingWave({ height: 6, peelSpeed: 9, hollowness: 0.8 }),
  craft: board({ length: 1.85, rails: "sharp", fins: 3 }),
  rider: { cast, outfit: "surf", stance: "sideways", poses: surfPoses },
  controls: { lean: "steer", crouch: "pump", grab: "trick" },
  score: [barrelTime, airs, carves, closenessToLip],
  locations: [emeraldBay, stormReef],
});
```

The same shape covers the others:

| Sport | Surface | Craft | Phone controls | New engine work |
|---|---|---|---|---|
| Surf | Breaking wave + swell | Planing board | Left thumb steers, right thumb pumps and grabs | Breaking wave, planing, barrel |
| Kayak | River | Hull + paddle | Each thumb is a paddle blade | River currents, rapids, rocks, rolling |
| Paddle board | Swell + flat water | Board + paddle | Swipe to stroke, tilt or drag to balance | Mostly reuse; balance model |
| Snowboard | Snow terrain | Edged board | Same as surf | Snow trails, terrain, trees |

The rendering and physics run in a worker so that menus and page activity cannot stall the game. If a phone cannot do that, the same code runs on the main page.

## The hard parts

**The breaking wave.** A normal ocean mesh only moves up and down, so it cannot curl. Ours is a sheet swept along the crest: at each point, a cross-section curve goes from swell, to steep, to throwing lip, to barrel, to whitewater. The seabed shape and the wave's peel speed decide where each part is in that sequence. The lip falls under real gravity, and where it lands it hands over to foam and spray. This look is the project's biggest technical risk, so it is built first.

**The rider.** Up close, a weak character ruins everything else. The approach is in "The cast" above. It is the second-biggest risk, so it is tested early too.

**Feel.** Physics gives the base, then we tune: help holding a line, forgiving landings, early hints of the wave's next section. Every tuning value can be changed live in a debug panel.

**Rivers.** Water flow is solved once at build time and saved as current and height maps, which both physics and drawing read. Phones never run the solver.

## Performance

Your OnePlus 15R has a [Snapdragon 8 Gen 5 and a 165 Hz screen](https://www.androidcentral.com/phones/oneplus/oneplus-15r-specs-confirmed-snapdragon-8-gen-5-and-165hz-display), so it is a fast phone. Running well there does not prove that older phones will cope, so we set two phone targets. All of these are goals, not measurements. M0 tests them.

| | OnePlus 15R and recent flagships | Older supported phones | Desktop |
|---|---|---|---|
| Frame rate | 120, if the browser allows it | Steady 60 | 60 to 120 |
| GPU time per frame | 7 ms or less | 11 ms or less | 7 ms or less |
| CPU time per frame | 3 ms or less | 5 ms or less | 4 ms or less |
| Download before playing | 8 MB or less | 8 MB or less | 15 MB or less |
| Load to playable on 4G | 6 seconds or less | 8 seconds or less | n/a |
| Heat | No slowdown after 10 minutes | No slowdown after 10 minutes | n/a |

"Older supported phones" means iPhones from about 2021 on iOS 26 or later, and mid-range Android phones from about 2023. Browsers may cap web pages below the screen's full refresh rate, so M0 measures what we actually get.

GPU budget on older phones: water shape 1.5 ms, shadows 1, world and rider 2.5, water shading 3, spray and foam 1.5, final image 1.5.

How we stay there:

- **Resolution follows measured GPU time.** Text and buttons always stay sharp.
- **Three quality levels,** picked by a short test while loading, not by guessing from the device name.
- **Few, well-ordered passes.** Phone GPUs draw in small tiles, and moving images in and out of memory costs time and heat. We draw in as few passes as possible and discard temporary data on the chip.
- **Water detail near the camera only.** The mesh is dense by the rider and coarse at the horizon.
- **No memory allocation during play** in our own code, and no shader compiling mid-game.
- **Heavy work happens at build time:** character sculpting, river flow, distant lighting and texture compression.
- **At most four storage textures per shader stage,** the limit every WebGPU device guarantees.

## Milestones

Each one ends in something you can open on your phone. We do not start the next until its gate passes.

**M0. Prove the two big risks.**
- *Wave:* renderer core, breaking wave, sky, basic water, a sliding board, performance readout.
- *Rider:* one rider sculpted from code, on the shared skeleton, crouching, twisting and reaching on a turntable.

*Gate:* the barrel looks right from the front, behind and inside; CPU and GPU agree on the surface to within 2 cm; joints hold their shape; the rider looks good filling a phone screen; frame times on the OnePlus meet the target; the same build draws correctly on an iPhone, where [canvas flicker has been reported](https://bugs.webkit.org/show_bug.cgi?id=301627). If the wave misses budget, we bake its shapes into textures. If the rider looks weak, we simplify the design before adding detail.

*Status, 26 December 2026:* built, along with parts of M1 (board physics, touch and keyboard controls, chase camera, wake and rail spray, barrel timer). CPU and GPU agree on the surface to within 2.2 mm. Still open: frame times on the OnePlus and the check on an iPhone.

*Update, 1 January 2027:* the painted coast is gone. Each break has a real shore with parallax, whitewater rolls in domes with mist over the impact, the lip tears into strands, and the wake belongs to the water. Surf takes 1.9 to 2.9 ms of GPU time at 1080p on an RTX 2070 Super. Phones are still untested.

**M1. One perfect ride.** Rider on the wave, surf physics, touch and keyboard controls, spray, barrel camera, sound, wipeouts, scoring, one location.
*Built so far:* a board with weight, spin, twelve hull patches and fins that stall; a rider whose legs and balance carry the load; jumps, spins, flips and grabs; ragdoll falls. `src/surf/moves.ts` names each air, turn and barrel, ready for scoring and combos. Scoring, combos, the tutorial and reactive audio are in place. Physical phone tests remain open.
*Gate:* someone who has never seen it gets a barrel within five minutes, and wants another go.

**M2. Surf launch.** All four riders with faces and outfits, second location, tricks, challenges, replay director, ghosts, tutorial, hub page, installable app, live at `games.haffi.dev`.
*Gate:* targets met on the OnePlus, one iPhone and one laptop, and riders are recognisable by silhouette.

**M3. Kayak.** River surface, two-thumb paddling, rapids, eddies, rolling, one river with time trials.
*Gate:* no sport-specific code added to the engine's core parts. The same riders work with only new outfits and poses.

*Built so far:* Cascade Gorge has 13 gates, three ledges, rock collisions, eddies, a recovery roll, a ghost and replay, and new Blender paddle actions. The gorge is a full 3D place now: eroded cliffs, conifers, waterfalls and a clear river, drawn by shared engine parts that Surf can use too. Check the two-thumb controls and performance on physical phones before closing this milestone.

**M4. Paddle board.** Calm-water touring and downwind racing.
*Gate:* mostly built from existing parts. If not, we fix the engine before going on.

**M5. Snowboard and body control.** Snow surface, carved trails, one mountain, and optional camera control for every game. Video is processed on the device and never uploaded.
*Gate:* the engine runs a sport with no water in it.

*Built so far:* the Ravenhorn, a 900 m run with 15 gates, seven jumps, spins, two grabs, switch riding, falls, replays and a ghost. Snow keeps every groove for 44 m round the rider. Riders have winter clothes and move with full-body clips from Booca All Sports. No water code runs. Body control is not started. Check the touch controls and performance on physical phones before closing this milestone.

Skateboarding, skiing, mountain biking and sailing are natural next candidates. Online leaderboards can follow M2. Live multiplayer is out of scope for now.

## How we check quality

- **Lab page** (`/lab`): each engine piece on its own, with a fixed camera and frozen time, so the same frame can be compared before and after a change.
- **Automatic screenshots** on a real GPU. I confirmed that headless Chrome on this machine reaches the RTX 2070 through WebGPU from a worker, using Vulkan flags.
- **Physics tests** without graphics: a scripted surfer must hold a ride, a kayak must track straight, a dropped board must settle.
- **Simulators on Xandar** (M1 Mac, iOS 18.4) for menus, touch layout, screen notches, rotation and the "WebGPU not available" message. They cannot run the games: Safari has WebGPU only from iOS 26, and there are [open doubts](https://bugs.webkit.org/show_bug.cgi?id=300146) about WebGPU in the iOS simulator at all. No Android emulator is installed.
- **Real phones** (a OnePlus 15R and an iPhone on iOS 26 or later, both from M0) for speed, heat and feel. Browsers allow WebGPU only on secure pages, so phone builds go to an HTTPS preview address. The readout has a button that copies a performance report for you to paste back.
- **Character sheet:** every rider drawn in every key pose, from four sides and as a silhouette, after each change to the body code.
- **Ghosts store positions, not button presses,** because browsers can differ slightly in maths and drift apart over a run. Snowboard stores button presses, since its ghosts never leave the device, and drops any that no longer end the same way. Sharing them would need positions.

## Where the code goes

```txt
libraries/engine/        @haffi/engine
apps/games/              games.haffi.dev (Vite, Solid menus, Tailwind, static Cloudflare Worker)
  src/surf/  src/kayak/  src/paddle/  src/snow/
  src/lab/               test scenes
  cast/                  rider recipes, outfits and poses, built into glTF
  assets/                textures and sounds, compressed at build time
```

Deployment gets its own workflow, like `tutor`, so that game changes do not redeploy the other apps.

## Launch checks

- Use `/surf?stats` on each device. Start a ride, play for ten minutes, then tap the frame rate and choose **Copy report**. Compare the opening and latest minute for slow frames, CPU, GPU where available and resolution scale. Repeat on the heaviest break. Check rotation, backgrounding and touch controls.
- Have a new player try Quick ride without coaching from another person. Time the first barrel.
- Check the four riders at gameplay scale on the smallest target phone, including hand placement during paddling, a pop-up and a landing.
- Verify home screen installation, a cold offline start after saving, and sharing a clip with the native share sheet.
