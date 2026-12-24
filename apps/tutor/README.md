# Lingua

A conversational language tutor at [lingua.haffi.dev](https://lingua.haffi.dev). Choose **Natural**
for Old Norse, Farsi or Latin and **Fictional** for Dothraki, Elvish (Quenya), Chakobsa (Fremen) or Klingon.
Farsi starts with modern Iranian Persian and switches to Classical Persian for historical texts.

The conversation, reading and quiz buttons fill in an editable first message.
Enter sends a message, Shift+Enter inserts a line break. **New lesson** opens a language chooser.
A new lesson appears in history when you send a message or speak to Lingua on a call.
Use the sidebar button beside Lingua to show or hide history. Search by first message or
filter by language. Select a lesson to resume it or use its trash button to delete it.

Use the language button in the header to switch lessons. On small screens, **+** starts a new one. The message box expands while you type. Focus it to show special characters.
The speaker button appears when there is text to preview.

Use the sliders button to the left of the message box to open playback settings.
**English voice** reads explanations and speaks English during calls. The next row
uses the language name, such as **Old Norse voice**. It controls words and phrases
in that language, including during calls. Tap play beside a name to preview it.
Tap the name to select it. Lingua remembers the English choice and each lesson
language’s voice separately in this browser.

**Playback mode** switches between Cloud, Device (where supported) and Basic.
The language voice picker is available in Cloud mode. Its samples are generated
at build time using one practice phrase per language. Replays reuse the recording
in the current tab and leave the selection unchanged.

**Read aloud** highlights each word as the audio plays. Tap a word to continue from there.
Pause, resume or stop above the message box while scrolling. If the next clip
is still loading, the spinner indicates which language is being prepared.
A Persian passage plays line by line in the Persian voice before English narration
resumes. Scrolling manually stops the automatic scrolling until the next seek or play.
With playback off, tapping an example plays just that phrase. Italic pronunciation
guides are silent. For example, in `«سلام» [salām] means “hello”`, only the Persian
greeting and the English explanation are spoken. New replies mark guides with
square brackets. Older lessons use the same display when a guide can be identified.

Lingua follows your device's light or dark setting until you use the moon or sun button
beside **New lesson**. Your browser remembers the choice when local storage is available.

The Quill wordmark and icon use outlines from [Great Vibes](https://fonts.google.com/specimen/Great+Vibes).

## How it works

- Lingua opens without sign-in. A random, secure, HTTP-only cookie identifies a browser
  profile for one year. People who use the same browser profile share its lessons.
  Clearing the cookie loses access to the history. Delete unwanted lessons from
  the sidebar before clearing cookies. The old shared sessions are retained separately
  and cannot be reached through the public routes.
- Each IP address can make up to five call connections, 12 combined chat and call turns,
  and 30 combined speech requests, voice previews, narration clips, call sentences, practice checks and transcriptions per minute. [Workers rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
  are approximate and local to a Cloudflare location. Total spend can still vary with traffic.
  Device and Basic playback run locally.
- Each browser and language pair gets its own SQLite Durable Object running Cloudflare's
  [OpenCode harness](https://developers.cloudflare.com/agents/harnesses/opencode/).
  The harness opens the [Workerd host](https://opencode.ai/docs/build/sdk/cloudflare/)
  on demand, schedules wake-ups for interrupted work and closes idle hosts.
  History lists read a separate index of session IDs, first-message titles and activity times.
  Switching to the harness starts a fresh index. Earlier lessons remain in the old objects
  and no longer appear in the app.
- Chat, voice notes and calls share the selected OpenCode session. Different lessons can
  run concurrently. Each lesson accepts one turn at a time. Recording IDs deduplicate
  submissions, and interrupting a call aborts only its current operation.
- The SDK owns sessions, history and turn execution. The adapter sends the teaching prompt and
  up to 25 recent conversation messages to [GLM-5.3 on Workers AI](https://developers.cloudflare.com/ai/models/%40cf/zai-org/glm-5.3/).
  Model use can incur charges, including during local development. The UI shows the latest
  150 SDK records after filtering out internal events. Chat displays each reply once complete. Calls stream the same response to the voice agent.
- Tool use is denied. The app has no binding to agent-runner, its files, credentials or backups.
  There is no public OpenCode API. No separate provider key or R2 bucket is required.

## Interface

The browser app uses [Solid 2](https://docs.solidjs.com) and Vite and lives in `src/app`.
Components read signals and hold no audio code. `playback.ts`, `call-session.ts` and
`recorder.ts` are plain TypeScript that report their state through signals, and `lesson.ts`
sends messages and switches lessons. Signals update after the current task, so code that
measures or focuses the page right after a change calls `flush()` first. The voice client for
calls is a separate file that loads once the page is idle.

Vite writes content-hashed `app-*.js`, `app-*.css` and `index.html` to `dist` (cleaning stale
`app-*` files without clearing the speech files there). The Worker serves `index.html` itself
to set the lesson cookie, and caches hashed bundles and fonts as `immutable`.

The sun on the welcome screen and the orb on a call are the same canvas, drawn by the shader in
`orb-shader.ts`. `orb.ts` moves it between screens. It draws one frame while resting, animates
only during calls and lowers its resolution on devices that can't keep up. Browsers without WebGL
get a plain gradient ball. Each language's scene lives in `landscape.ts` and its sky color in
`style.css`. Newsreader and Noto Naskh Arabic are served from `/fonts` with immutable caching.

## Development and deployment

Run `pnpm install --frozen-lockfile` at the repository root. From this directory, authenticate
with `pnpm wrangler login` if necessary. Deployment needs Workers, Workers AI and Containers
access. Use Node 22.19+ and an active Docker daemon with BuildKit. Local development uses a
local database and remote Workers AI.

```sh
pnpm dev
```

The tutor's `pnpm check` runs the harness in Miniflare with simulated model responses
and no external inference. It checks lesson isolation, voice-note retries, call streaming,
interruption and reopening the same SQLite storage after a restart.

Run `node --test scripts/history.test.mjs` against the local dev server to check session
isolation, reopening and deletion. This uses two Workers AI prompts with a fresh cookie.
To work on the interface with hot reload, run `pnpm dev:worker` and `pnpm dev:ui` in two
terminals after one `pnpm build`, then open the Vite address. Vite sends lessons, speech and
calls to the local Worker. `pnpm dev:worker` leaves the speech container off, so choose **Basic**
playback. Run `pnpm build` again to see interface changes through the Worker itself. Run `pnpm check` and
`pnpm build` at the repository root before deploying. Pushes to `main` that
change this app deploy it with `.github/workflows/deploy-tutor.yml`. To deploy by hand, run
`pnpm deploy:tutor` from the root. Development and deployment run `pnpm voices` using a local Docker build. It
exports the three Lingua Neural models to half-precision ONNX and splits the Device
versions into 20 MiB files. It also fetches pinned Kokoro and Paola weights for the
default greeting clips at both speeds. Those weights stay outside the public assets.
Wrangler builds the speech server from the app Dockerfile using those weights. The
image runs as an unprivileged user with no outbound internet and no storage mounts.

Before each build, Wrangler runs `opencode/build.mjs` to bundle the OpenCode SDK as a separate
module. Only the first lesson loads it. In the main script its 11 MB would be parsed on every
start and could exceed Cloudflare's one-second startup limit. Run `pnpm wrangler check startup`
to measure it.

While the local Worker is running on port 8787, run `pnpm test:container` here to verify
access controls, both speeds for each language and a six-request speech burst. On this Linux host Wrangler can time
out starting its Docker proxy. To work on the rest of the app, run `pnpm build`, then
`pnpm wrangler dev --enable-containers=false` and select **Basic**. To check the live
Worker, run `TUTOR_LIVE=1 pnpm test:container`. This uses paid compute and leaves lessons untouched.

Pull requests that touch this app get a preview at `tutor-pr-<N>.preview.haffi.dev` from
`.github/workflows/preview-tutor.yml`. It deploys `env.preview` from `wrangler.jsonc`, which
has no routes, with its own lessons and speech container. `.github/workflows/cloudflare-cleanup.yml`
deletes the Worker, its container application and its registry images when the PR closes.

Both workflows build with `.github/actions/build-tutor`. It caches the Lingua Neural models until
`voices/Dockerfile`, `export.py` or `timing.py` changes, and the prerecorded clips until anything
that affects their audio changes. If `scripts/voices.mjs` or `scripts/clips.mjs` starts importing
another file, add that file to the clip cache key in the action.

The custom domain and account are configured in `wrangler.jsonc`. Use a Workers
Paid plan with [Cloudflare Containers](https://developers.cloudflare.com/containers/platform/pricing/).

## Lesson material

The reading prompts use the opening of [Njáls saga](https://langeslag.uni-goettingen.de/on/intros.html),
a line from [Saʿdi’s Golestān](https://ganjoor.net/saadi/golestan/gbab1/sh10) and the opening
of [Caesar’s Gallic War](https://m.thelatinlibrary.com/caesar/gall1.shtml). The Persian greeting
example follows [Chai and Conversation](https://www.chaiandconversation.com/speak-persian/how-greet-people-different-times-day-say-goodbye-and-introduce-yourself).
Fictional lessons use short beginner references in the tutor prompt. New scenes are practice
exercises. Explanations and corrections are generated and can contain errors.

- Dothraki greetings and farewells follow [David J. Peterson’s examples](https://dothraki.com/2011/10/hajas-zhey-khal/).
  Vocabulary and stress rules follow [Dothraki 101](https://dothraki.com/dl/dothraki101.pdf).
- Elvish teaches Quenya, keeping Tolkien’s documented forms separate from Neo-Quenya.
  The greeting and practice vocabulary draw on Paul Strack’s [Eldamo lexicon](https://eldamo.org/)
  ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and
  [introductory grammar](https://eldamo.org/intro-quenya/eldamo-intro-quenya-01.html).
- Chakobsa teaches the Fremen language of the Dune films. The tutor uses the 20 spoken forms in
  David J. Peterson and Jessie Sams’ [common expressions](https://dedalvs.com/work/dune-part-two/misc/common_chakobsa_expressions.pdf).
  The approximate IPA readings follow their stress cues and Peterson’s
  [pronunciation guide](https://dedalvs.com/work/dune/misc/chakobsa_pronunciation.pdf).
  Compare with the [reference audio](https://dedalvs.com/work/dune-part-two/misc/audio/).
  Lingua synthesizes its own examples. Other words have estimated stress. Basic uses k for q.
- Klingon follows the Klingon Language Institute’s [phrases](https://www.kli.org/about-klingon/klingon-phrases/)
  and [spelling and grammar notes](https://www.kli.org/duolingo/express-an-action/).
  Capitalization and apostrophes matter.

Review rights before publishing, especially the [Tolkien Estate’s guidance on invented languages](https://www.tolkienestate.com/frequently-asked-questions-and-links/).

## English voice

**Fable** is the default English voice for explanations and calls. The seven
[Kokoro 82M voices](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md)
are available without signing in. Unlocking owner access also enables six
[Deepgram Aura-2 voices](https://developers.deepgram.com/docs/tts-models) on Workers AI.
A call keeps the choice it started with. When locked, a saved paid choice falls back to Fable.

Kokoro runs in the existing Cloudflare speech container with American English phonemes for
Heart, Onyx and Fenrir and British English phonemes for Fable, Isabella, Emma and George. It needs no separate
speech API key. [Container usage](https://developers.cloudflare.com/containers/pricing/) still applies.
The previews and call greetings use prerecorded clips. New replies can take a few seconds to
start, especially after the container has gone idle.

**Read aloud** sends English portions of a reply to Cloudflare through `POST /narrate`,
including when the example engine is set to Device or Basic. The endpoint checks the browser
cookie, origin and voice allowlist. Clips are limited to 160 characters for Kokoro and
1,000 for Aura-2. The browser alternates
these clips with examples played by the selected pronunciation engine. Tap again to stop.

### Highlight timing

- For multiword Aura-2 narration, the Worker sends the synthesized MP3 to
  [Nova-3 on Workers AI](https://developers.cloudflare.com/workers-ai/models/nova-3/)
  and matches recognized word times to the original text. This adds transcription
  usage and up to two seconds of waiting per clip. Previews and calls skip this step.
  Recognition timestamps are approximate. Missed words between matches use interpolation.
- Lingua Neural derives word boundaries from model frame counts where available.
- If timing is missing or does not match the displayed words, the browser estimates
  timing from word length and pauses. Kokoro, Paola and Basic use that fallback.

## Pronunciation

Tap **Listen** on a greeting or a marked phrase in a new reply. In the composer, the speaker
reads the selected text or the entire draft (up to 300 characters) without sending a chat message.
Use **Normal** to switch to **Slow**, and tap the playing control again to stop.

The default greeting in each language is a small precomputed audio clip. Changing the
voice also changes how greetings are generated. Lesson examples use only the self-hosted
models or Basic, with no requests to paid playground providers. Container usage can
still incur Cloudflare charges.

- **Cloud** (default) sends the phrase, language, voice and speed to the Worker's
  `POST /speak` route. Playback and calls share a pool of two Cloudflare Containers.
  One container handles ordinary traffic. The second starts on demand when requests
  overlap. Each runs one inference at a time on one CPU with 3 GiB RAM and a 2 GB disk.
  Each stops after two idle minutes. The first request can take longer.
  Up to eight more requests can wait in arrival order for up to 15 seconds. When the
  queue fills or a wait expires, the Worker returns 503 and manual playback can use
  Basic. The separate per-IP limits still return 429. The app does not persist phrases
  or audio from this route.
- **Device** runs Lingua Neural for Farsi, Latin or Old Norse in a web worker. The first request
  downloads about 61–74 MiB before compression including shared runtimes. Large files
  allow private browser caching for one day.
- **Basic** uses [eSpeak NG](https://github.com/ianmarmour/espeak-ng.js) locally. It also
  plays automatically when neural synthesis fails. Neither local mode sends phrases to
  the speech server.

### Voice models

**Piper · Paola** is the default Cloud voice for every lesson language in chat
and calls. The eight **Kokoro 82M** voices follow Paola in the picker. Lingua remembers
your choice for each language in this browser. For Chakobsa both models receive IPA directly. Other languages use approximate eSpeak NG
phonemes. Quenya uses `qya`, Klingon preserves letter case using `piqd`, and Dothraki
uses a custom spelling and stress transformation with Spanish phonemes. Use English
for microphone input in fictional lessons.

The three natural languages also offer **Lingua Neural** in the picker and in Device mode.

- Farsi uses [Piper Ganji](https://huggingface.co/rhasspy/piper-voices/tree/main/fa/fa_IR/ganji/medium).
  Use Persian script for playback.
- Latin uses [Ken-Z's Latin SpeechT5](https://huggingface.co/Ken-Z/latin_SpeechT5), a VITS
  checkpoint trained with Vox Classica audio. The tokenizer requires unmarked vowels, so
  macrons are removed for playback. Vowel length can be wrong.
- Old Norse uses [Piper Búi](https://huggingface.co/rhasspy/piper-voices/tree/main/is/is_IS/bui/medium)
  with a limited spelling-to-phoneme mapping based on the
  [UT Austin pronunciation guide](https://lrc.la.utexas.edu/eieol/norol/10).
  Its modern Icelandic voice approximates reconstructed sounds. Stress, vowel length
  and consonants can differ. Compare against [spoken readings from Cambridge](https://www.asnc.cam.ac.uk/spokenword/texts_on.php).

[Voice credits](voices/credits.txt) are available from the language label under the composer.

## Chakobsa speaking practice

Choose **Try saying it** under the greeting or a supported example in a reply. Select any
of the 20 expressions, listen and tap **Record**. After six seconds recording stops and waits for
your decision. **Check** uploads this take for phrase matching. **Cancel** or Escape
discards a take before upload. Closing during a check cancels the browser request.
The app keeps no practice audio, transcript or result in history or browser storage.
Ordinary voice notes and calls keep their existing English input for Chakobsa.

The recognizer sometimes misses a phrase or picks the wrong one. It checks for a
recognizable expression and cannot judge pronunciation or transcribe free conversation.
If a take does not match, try again in a quiet room. A cold container can delay the
first check.

- `POST /practice/chakobsa` accepts same-origin, cookie-bound mono 16 kHz PCM WAVs
  for known expressions. The Worker sends the audio alone to the named
  `tutor-practice` Speech object. A match returns a boolean to the browser.
- `Dockerfile.practice` builds a separate CPU image with a pinned
  [Q4 Wav2Vec2 model](https://huggingface.co/qnighy/wav2vec2-xlsr-53-espeak-cv-ft-ONNX).
  It starts only for practice, runs one inference at a time with no internet access
  and stops after two idle minutes. It uses the same resource limits as synthesis.
- After trimming silence, the model produces sound tokens. The matcher compares them
  to the 20 IPA readings without word breaks or stress. It declines ties and distances
  above 60% of the longer string. This provisional cutoff was selected using reference
  recordings and synthetic controls. Test with separate groups of learners before
  extending recognition to live calls.

## Voice practice

**Microphone** records a voice message in the composer. Natural languages default to **Auto**.
You can choose English, Farsi in Persian lessons, or experimental Latin in Latin lessons.
Fictional lessons use English transcription only.
Cancel or press Escape to discard. At 90 seconds recording stops and waits for Send or Cancel.
Any typed draft goes with the clip as a caption.

**Send** uploads the recording to Cloudflare. [Whisper](https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo/)
transcribes it. Auto can retry unclear language matches with the lesson language.
[Clef Omni](https://developers.cloudflare.com/changelog/post/2026-10-09-clef-omni-workers-ai/)
listens for broad cues like rushed speech, unclear endings and pauses. The tutor receives
the transcript, caption and any high-confidence observations. Recognition is fallible,
particularly on short clips and historical languages. Feedback is practice guidance,
not a phoneme-by-phoneme assessment.

Use the play button to pause or replay a message and tap its waveform to seek.
Expand **Transcript** to see what Lingua understood. The lesson stores the transcript
and observations. Lingua keeps the replay copy in this browser after a successful reply.
Deleting the lesson here removes its local recordings. Clearing site data or browser
storage eviction can also remove recordings. Earlier text-only transcripts have no audio.

**Call Lingua** appears in the empty composer. Allow microphone access to speak hands-free.
Calls stream microphone audio to Cloudflare until muted or disconnected. Tap **Mute**
as soon as you finish speaking. Lingua answers what you already said and keeps playing
while muted. Tap **Unmute** to speak again or talk over a reply to interrupt it.
Calls end after five minutes.
Say a word or phrase for a translation, try saying it back, or change the subject.
You can also ask for an exercise. Captions follow the current audio clip.
Use **CC** to hide them. When Lingua finishes, the example stays on screen and
**Replay** plays the same audio again locally. Select **Slow** in chat before calling
to slow down the lesson voice. Lingua leaves a pause on either side of examples.
If the tutor generates a reply but sends no audio, you can read it in the captions.
The call status also tells you when the model reaches its output limit.

Each call uses the current lesson and the same GLM-5.3 tutor as chat. Lingua stores completed
turns in OpenCode and does not save the audio or maintain a separate call history.
The lesson streams text to a separate voice agent, which selects the speech provider
for each phrase independently of the harness.

[Cloudflare Voice Agents](https://developers.cloudflare.com/agents/agent-class/communication-channels/voice/)
connects the browser to a dedicated Durable Object over a same-origin WebSocket. Deepgram
Flux detects turns and interruptions. Lingua keeps up to 25 seconds of microphone audio
in memory per turn for a multilingual Whisper transcription. Short phrases in Farsi
and Latin lessons also get a language-specific pass. If recognition takes more than
2.5 seconds, fails, or exceeds the audio buffer, Lingua can use Flux’s English transcript.
Short phrases, historical forms and fictional languages can be misheard. Lingua does
not grade pronunciation.

The selected English voice reads explanations. The speech container reads examples in the lesson
language. Calls use the selected Cloud voice, or the language default when manual
playback is set to Device or Basic.

## Voice settings

Open **Voice and playback settings → Voice settings & models** at `/settings/voices`.
Anyone can preview and choose voices and compare the self-hosted models on a custom
phrase. Voice selections apply to lessons in this browser. Comparison stars only
bookmark a model and voice inside the comparison tool.

**Owner access** reveals paid options on the same page. Aura-2 is selectable for
English narration. Other hosted providers are for comparison only. The Worker
checks access on model discovery, synthesis, account voice lookup and call setup.
Without a secret, or over HTTP, only the free options are available.
Configure a unique random `VOICE_LAB_PASSWORD` Worker secret of at least 32 characters,
plus any provider secrets listed below. Use Wrangler's secret commands directly against
the intended Worker. Never include keys in a URL, frontend bundle or PR workflow.
A preview must be trusted before adding credentials, since subsequent deployments
to that Worker can use them. Rotate the passcode to invalidate all sessions.

The Worker checks the passcode, issues an eight-hour host-only, secure, HTTP-only
session cookie, and checks the origin and rate limits for audio requests. Choose **Lock paid voices**
to clear this browser's session. Voice settings do not load or update lesson history.
Hosted voices are off until selected. Lingua voices run in a dedicated on-demand
instance of the speech container. Its image includes about 374 MiB of additional
model data. Only generated clips cross the network to the browser.

### Desktop development

Run `pnpm --filter @haffi/tutor playground` with Node 24, then open
[the local playground](http://127.0.0.1:8791). The desktop server binds to IPv4 loopback only and requires no sign-in. Override the port with
`PLAYGROUND_PORT`. No credentials are required for local voices.

- eSpeak NG works immediately. For local neural comparisons run
  `pnpm --filter @haffi/tutor playground:voices` once before starting the server.
  This downloads about 374 MiB of [Kokoro](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX)
  and [Piper Paola](https://huggingface.co/rhasspy/piper-voices/tree/main/it/it_IT/paola/medium)
  files to the ignored playground directory under `.wrangler`. The normal
  `pnpm --filter @haffi/tutor voices` build adds the three natural-language voices.
- Cloudflare Inworld uses the local Wrangler login and [AI Gateway credits](https://developers.cloudflare.com/ai-gateway/features/unified-billing/).
  The connection opens on the first explicit Cloudflare generation.
- Optional keys go in the tutor app's ignored `.dev.vars` or the shell environment.
  Restart after changing keys. Use `ELEVENLABS_API_KEY` for [Eleven v4 and Turbo](https://elevenlabs.io/docs/api-reference/text-to-speech/convert)
  with Text to Speech access and optional Voices read permission.
  Use `INWORLD_API_KEY` for [direct Inworld TTS-2 and Flash](https://docs.inworld.ai/api-reference/ttsAPI/texttospeech/synthesize-speech)
  with the Base64 credential as provided, without a Basic prefix.
  Use `OPENCODE_API_KEY` with [Console pay-as-you-go credit](https://opencode.ai/docs/console/models/)
  for Kokoro, Gemini, Grok, Voxtral and Sonic. Go subscriptions exclude speech.
- Select models and generate once. Changing the voice or text lets you compare
  another take. Identical requests reuse audio in this tab until reload. The time
  includes the full response and any cold start. Price estimates exclude fees,
  plan limits and retries. Save records a preferred model and voice for the
  language in this browser only. It has no effect on lessons.
- The suggested IPA is approximate. An override replaces the whole phrase on
  supported models. Check Klingon consonants and vowel length by ear.
