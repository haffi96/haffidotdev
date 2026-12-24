# Lingua Performance Improvements Plan

Goal: Make the tutor app (`apps/tutor`, Solid + Vite + Cloudflare Workers/Containers + WebGL orb) feel immediate and snappy end-to-end while preserving its visual polish, metal sun / call orb animations, and strict security/CSP model.

## Workstreams

### 1. Chat Streaming & Fine-Grained Solid Updates (P0)
- **Stream chat replies over SSE:** Negotiate streaming via `Accept: text/event-stream` on `POST /lesson/:lang` (preserving existing JSON full-history responses for non-streaming clients and tests). Reuse the `stream.tee()` path in `Lesson` / `createTutor` so GLM-5.3 deltas flow straight to the browser while OpenCode persists the same turn, emitting `event: reset` on OpenCode stream retries and building `done` authoritatively from persisted history.
- **Fine-grained Solid streaming & incremental append:** Stream deltas into a dedicated `streamingText` signal rendered by a single trailing streaming `<Article>` (`aria-busy` on `#messages`, stripped guillemets during streaming) without recreating prior articles or re-running `replyParts` / `Intl.Segmenter` per token; finalize only the completed turn on `done`.
- **Optimistic sidebar updates:** Add `upsertLesson()` in `src/app/history.ts` (merged cleanly with in-flight `/history` refreshes) so sending a message updates the history drawer locally without fanning out to all 6 `LESSONS` Durable Objects on every turn.

### 2. Fast Startup, Non-Blocking Scripts & Caching (P0)
- **Tiny CSP-safe boot script:** Replace render-blocking `app.js` (Vite `blockingScript` plugin) with a ~317-byte `/boot.js` (`public/boot.js`) plus `@media (prefers-color-scheme: dark)` CSS defaults so theme and URL-hash language apply with zero FOUC and zero inline scripts.
- **Leaner client bundle & hashed assets:** Move server-only LLM `prompts` out of `src/languages.ts` into `src/prompts.ts`, hash entry JS, CSS, and lazy chunks (`app-[hash].js`, `app-[hash].css`, `app-[name]-[hash].js`), clean stale assets on build, and prefetch `loadCalls()` on pointer/focus intent.
- **Parallel startup without locking the composer:** Start with `locked = false`, pass explicit `{ language, session }` targets from `select()` → `send()` → `request()`, and fetch `GET /lesson/:lang?session=...` in parallel with `GET /history` when `#lang/session` is present without overriding user actions taken before `/history` returns.
- **Browser & CDN caching + bfcache:**
  - Serve `/fonts/*`, `/speech/model-*`, and content-hashed Vite entry/chunks/CSS (`app-[hash].js`, `app-[hash].css`, `app-[name]-[hash].js`) with `public, max-age=31536000, immutable`.
  - Serve static `/speech/*.wav`, WASM runtimes, and icons with `public, max-age=86400, stale-while-revalidate=604800`, and unhashed `/boot.js`, `voice-worker.js`, and `/settings/voices/*` assets with `public, no-cache` (ETag revalidation, handling `304`). Keep `private, no-store` strictly on HTML and API routes (`/lesson/*`, `/history`, `/speak`, `/narrate`, `/transcribe/*`).
  - Sync theme and playback settings from `localStorage` on `pageshow` (`event.persisted`) in `App.tsx`, reloading only when owner access changed (`lingua-owner-changed`).

### 3. Speech Container, Audio Playback & Live Call Latency (P1)
- **Speech container (`voices/server.mjs`, `playground/local.mjs`, `voices/wav.mjs`, `speech-container.ts`):**
  - Precompile `espeak-ng.wasm` once into a `WebAssembly.Module` (`instantiateWasm`) instead of recompiling per call.
  - Batch multi-clause English text in `englishPhones()` into a single `espeak-ng -f` invocation (with automatic per-clause fallback on line-count mismatch).
  - Cache Kokoro style `.bin` `Float32Array` embeddings in memory instead of reading from disk per request.
  - Replace intermediate `Float32Array.map()` + `forEach` in `wav()` with a single direct Int16 write loop.
  - Track warm readiness in `Speech` DO to skip the redundant `/health` HTTP hop on warm requests (retrying connection errors only, never 35 s timeouts), and add a `POST /warm` endpoint whose promise `/speak` awaits instead of returning 429.
- **Client audio LRU cache & prefetch (`src/app/playback.ts`, `synthesis.ts`, `voice-worker.ts`):**
  - Add a 24 MiB byte-capped LRU cache of decoded `AudioBuffer` clips for `/speak`, `/narrate`, and Basic playback so repeat taps, replays, and backward seeks are instant (0 ms) without mobile memory bloat.
  - Keep at most 1 self-hosted container request in flight at a time (preventing unnecessary overflow container cold starts), serialize Device worker synthesis with request-ID matching, and allow 2-clip prefetch for paid Aura-2 narration.
  - Precompile `espeak-ng.wasm` once in the browser and in `voice-worker.ts`, and fetch `espeak-ng.js` + `espeak-ng.wasm` in parallel with ONNX model chunks.
- **Live calls (`call-agent.ts`, `call-listen.ts`, `src/app/call-player.ts`, `index.ts`):**
  - Fire-and-forget `SPEECH` warm-up on `Call.onCallStart()` to hide container startup behind the greeting.
  - Skip the 2.5 s Whisper pass in `callTranscript()` for fictional languages when Flux already produced a non-empty English transcript.
  - Decode incoming call clips immediately in `callPlayer.enqueue()` in parallel with the currently playing clip.
  - Consolidate `Call` DOs per `(language, browser)` and pass `speaker`/`example`/`pace` in connection headers so changing voice or speed avoids cold DO starts.

### 4. Smooth WebGL Metal Sun Orb, Animations & Zero Reflow Thrashing (P2)
- **WebGL metal sun / call orb (`src/app/orb.ts`, `src/app/orb-shader.ts`):**
  - Precompute the 3 ring plane normals once per fragment instead of per supersample and per reflection call.
  - Keep crisp 2×2 supersampling for the resting sun (which paints once and stops rAF), while switching active animated calls to single-pass shading with premultiplied analytical silhouette + hole-edge AA and a 768px animated resolution cap — cutting GPU shader cost by ~4× so calls hold 60–120fps without dropping quality.
  - Cache `clientWidth` via `ResizeObserver` instead of reading layout inside `paint()`, eliminate per-frame uniform array allocations, and pause/wake rAF cleanly on `visibilitychange`.
- **Eliminate forced synchronous layouts:**
  - Optimize `fit()` in `Composer.tsx` to avoid double reflows per keystroke, and read `entry.borderBoxSize` in `#composer`'s `ResizeObserver`.
  - Cache `#thread` and `#composer` bounds in `playback.ts` (`followWords`) and streamline `wordStarts()` in `word-timing.ts`.
  - Cache computed color/dimensions in `recorder.ts` (`waveform`), guard `time()` updates to second boundaries, and use a `Float32Array` ring buffer instead of `Array.unshift`.
- **GPU-composited animations & scroll performance (`style.css`, `Messages.tsx`):**
  - Restore missing `@keyframes drift` for loading spinners.
  - Replace `#thread`'s scroll-container `mask-image` with a static `pointer-events: none` bottom fade overlay (`main::after`) below `#composer` (`contain: layout style`).
  - Make `seek-pulse` GPU-composited (`opacity` animation instead of `background-color` + `box-shadow`).
  - Replace `article:has(.read-aloud[data-playing])` with `article.reading`.

### 5. Secondary & Edge-Case Wins (P3)
- **History drawer (`Lessons.tsx`):** Reuse module-level `Intl.DateTimeFormat` instances and pre-lowercase titles in a Solid memo.
- **Voice-note waveforms (`recordings.ts`, `VoiceNote.tsx`):** Cache computed 25-bar peak arrays in memory so revisiting lessons doesn't re-read WAV blobs from Cache Storage or rescan PCM samples.
- **Worker base64 encoding (`listen.ts`, `index.ts`):** Use `Buffer.from(...).toString("base64")` via `nodejs_compat`.
- **Voice settings (`/settings/voices`):** Defer `/settings/voices/models` fetch until `<details id="compare">` opens (or owner/desktop mode), and cache fetched Aura-2 preview blobs in `playground/settings.ts`.

## Verification
- Expand Miniflare harness and speech tests (`scripts/harness.test.mjs`, `scripts/speech.test.mjs`) to verify chat SSE streaming, fictional-language call fast-path, and batched `espeak-ng` English phonemes.
- Run `pnpm check` and `pnpm build` across the monorepo.
