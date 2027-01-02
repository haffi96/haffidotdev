import type { Gear } from "@haffi/engine/rider/gear";
import type { BestRide, ReplayAction } from "../surf/replay.ts";
import type { View } from "@haffi/engine/renderer";
import type { RiderId } from "@haffi/engine/rider/cast";
import type { CameraName } from "../surf/camera.ts";
import type { Cue } from "../surf/coach.ts";
import type { BreakName } from "../surf/location.ts";
import type { ScoreFrame } from "../surf/score.ts";
import type { OceanFrame } from "../surf/ocean.ts";
import type { Move } from "../surf/moves.ts";
import type { SoundFrame } from "../surf/sound.ts";
import type { Controls } from "../surf/surfer.ts";

export type QualityName = "low" | "medium" | "high";

export type ShotOptions = {
  breakName?: BreakName;
  width: number;
  height: number;
  time: number;
  view?: string;
  camera?: View;
  /** Draw the rider alone on a turntable instead of the sea. Degrees. */
  turntable?: number;
  poses?: typeof import("./poses.ts").stages[number];
  rider?: RiderId;
  gear?: Gear;
  /** Another set of clothes that people/build.py made, such as `snow`. */
  outfit?: string;
  stance?: { crouch?: number; lean?: number; side?: 1 | -1; bind?: boolean; smile?: number };
  /** Surf for `time` seconds first. Each entry holds its controls until its own time, then the next takes over. */
  ride?: { ocean?: boolean; paddleAt?: number; camera: CameraName; script: [until: number, steer: number, pace: number, press?: 0 | 1][] };
  /** Paddle Cascade Gorge on autopilot, from `from` seconds into the run. `time` counts from there. `close` puts `camera` in the boat's own space. */
  kayak?: { from?: number; menu?: boolean; close?: boolean; /** Through the rider's own eyes. */ first?: boolean };
  /** Ride Ravenhorn on autopilot, from `from` seconds into the run. `close` puts `camera` in the rider's own space: x to the left of travel, z ahead. */
  snow?: { from?: number; menu?: boolean; close?: boolean; /** Through the rider's own eyes. */ first?: boolean };
  quality?: QualityName;
  scale?: number;
  /** Draw this many times, to measure GPU time. */
  frames?: number;
  /** Step a ride at 60 Hz and measure throughput without per-frame image readback. */
  runFrames?: number;
};

export type Stats = {
  fps: number;
  /** 95th percentile gap between frames, milliseconds. */
  slowest: number;
  /** Milliseconds; 0 when the browser does not measure it. */
  gpu: number;
  passes: number[];
  cpu: number;
  scale: number;
  width: number;
  height: number;
  quality: string;
  barrel: number;
  covered: boolean;
  speed: number;
};

/** What a running game tells the page. */
export type GameEvent =
  | { type: "riderReady"; id: RiderId; gear: Gear }
  | { type: "riderFailed"; id: RiderId; gear: Gear; message: string }
  | { type: "bestRide"; ride: BestRide }
  | { type: "playhead"; time: number; paused: boolean; sound: SoundFrame; clip: boolean }
  | { type: "replayFailed"; ghost: boolean }
  | { type: "returning" }
  | { type: "barrelEntered" }
  | { type: "ocean"; frame: OceanFrame }
  | { type: "score"; score: ScoreFrame }
  | { type: "sound"; frame: SoundFrame }
  | { type: "stats"; stats: Stats }
  | { type: "move"; move: Move }
  | { type: "lesson"; cue: Cue }
  | { type: "ride"; barrel: number; over: boolean }
  | { type: "lost"; message: string }
  | { type: "error"; message: string };

/** What the page asks of a running game. */
export type GameCommand =
  | { type: "sound"; on: boolean }
  | { type: "controls"; controls: Controls }
  | { type: "resize"; width: number; height: number }
  | { type: "camera"; name: CameraName }
  | { type: "fitting"; turn?: number }
  | { type: "rider"; id: RiderId; gear?: Gear }
  | { type: "replay"; action: ReplayAction }
  | { type: "play"; on: boolean; ocean?: boolean }
  | { type: "paddle" }
  | { type: "teach"; on: boolean }
  | { type: "pause"; on: boolean };

export type GameOptions = { rider: RiderId; gear?: Gear; quality: QualityName; breakName?: BreakName; reducedMotion?: boolean };
export type StartOptions = GameOptions & { width: number; height: number };

export type ToWorker =
  | GameCommand
  | { type: "start"; canvas: OffscreenCanvas; options: StartOptions }
  | { type: "shoot"; options: ShotOptions }
  | { type: "film"; options?: ShotOptions }
  | { type: "parity" };

export type FromWorker =
  | GameEvent
  | { type: "ready" }
  /** WebGPU does not work in a worker here; the page should run the game itself. */
  | { type: "refused"; message: string; unsupported: boolean }
  | { type: "shot"; blob: Blob; gpuMs: number; passMs: number[]; loadMs: number; run?: { frames: number; fps: number; gpuSamples: number; meanGpuMs?: number; p95GpuMs?: number }; errors: string[] }
  | { type: "parity"; results: { breakName: BreakName; time: number; points: number; worstMm: number; meanMm: number; worstNormalDeg: number }[] };
