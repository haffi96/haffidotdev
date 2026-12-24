// The lesson stores the transcript and an opaque ID. Audio stays in the
// browser's Cache Storage after processing and is never fetched by URL.
const memory = new Map<string, Blob>();
const peaks = new Map<string, string[]>();
const key = (session: string, id: string) => "/voice-notes/" + session + "/" + id;
const cache = () => caches.open("lingua-voice-notes");

export function cachedPeaks(session: string, id: string) {
  return peaks.get(key(session, id));
}

export function savePeaks(session: string, id: string, bars: string[]) {
  peaks.set(key(session, id), bars);
}

export async function saveRecording(session: string, id: string, audio: Blob) {
  const path = key(session, id);
  try {
    await (await cache()).put(path, new Response(audio));
    return true;
  } catch {
    memory.set(path, audio);
    return false;
  }
}

export async function forgetRecordings(session: string) {
  const prefix = key(session, "");
  for (const path of memory.keys()) if (path.startsWith(prefix)) memory.delete(path);
  for (const path of peaks.keys()) if (path.startsWith(prefix)) peaks.delete(path);
  try {
    const store = await cache();
    for (const request of await store.keys()) {
      if (new URL(request.url).pathname.startsWith(prefix)) await store.delete(request);
    }
  } catch {
    // Storage may be disabled in this browser.
  }
}

export async function findRecording(session: string, id: string) {
  const path = key(session, id);
  const saved = memory.get(path);
  if (saved) return saved;
  const response = await (await cache()).match(path);
  return response?.blob();
}

// Only one recording plays at a time. Its player registers how to reset itself.
let release: (() => void) | undefined;
export function claimPlayback(reset: () => void) {
  release = reset;
}
export function releasePlayback(reset: () => void) {
  if (release === reset) release = undefined;
}
export function stopRecordingPlayback() {
  release?.();
}
