/** Record just the rendered game and optional game audio. No microphone,
 * screen permissions, overlays, uploads or recording cost during play. */
export const canRecord = () => typeof MediaRecorder !== "undefined" &&
  typeof HTMLCanvasElement.prototype.captureStream === "function";

export const captureClip = (canvas: HTMLCanvasElement, audio: MediaStream | undefined, name: string, done: (file?: File) => void) => {
  const stream = canvas.captureStream(30);
  const release = () => stream.getVideoTracks().forEach(track => track.stop());
  try {
    for (const track of audio?.getAudioTracks() ?? []) stream.addTrack(track);
    const mimeType = ["video/mp4", "video/webm"].find(type => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    let failed = false;
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onerror = () => { failed = true; };
    recorder.onstop = () => {
      release();
      const mp4 = recorder.mimeType.includes("mp4");
      done(failed || !chunks.length ? undefined : new File(chunks, name + (mp4 ? ".mp4" : ".webm"),
        { type: mp4 ? "video/mp4" : "video/webm" }));
    };
    recorder.start();
    return () => { if (recorder.state !== "inactive") recorder.stop(); };
  } catch (error) {
    release();
    throw error;
  }
};
