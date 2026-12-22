import type { TranscriptMessage, VoiceTurnMetrics } from "agents/voice/client";

// The SDK omits the first-audio timing when no clip was sent. A provider
// returning no audio can still produce a "completed" turn with a transcript.
export function turnFeedback(turn: VoiceTurnMetrics, last?: TranscriptMessage) {
  const silent = turn.finalInputToFirstAudioMs === undefined;
  const caption = silent && last?.role === "assistant" ? last.text : undefined;
  switch (turn.outcome) {
    case "completed":
    case "tts_error":
      if (silent) return { notice: "Audio unavailable", caption };
      return { notice: turn.outcome === "tts_error" ? "Some audio unavailable" : "" };
    case "output_limit":
      return { notice: "Reply cut short", caption };
    case "content_filtered":
      return { notice: "Try rephrasing your question" };
    case "model_error":
    case "no_output":
    case "error":
      return { notice: "Couldn’t finish the reply. Try again." };
  }
}

// Flux detects turn boundaries from 16 kHz mono PCM16, even when the
// browser stops sending mic frames. Allow two extra 100 ms capture frames.
export const endOfTurnMs = 1800;
export function callSilence(reason: "mute" | "keepalive") {
  const ms = reason === "mute" ? endOfTurnMs + 200 : 80;
  return new ArrayBuffer(ms * 16 * Int16Array.BYTES_PER_ELEMENT);
}

export type CallCaption = { phrase: string; example: boolean; reading?: string; fallback?: boolean };

// Voice Agents synthesizes sentences concurrently but drains binary frames in
// order. Keep the caption on its clip so a slow voice can't swap the captions.
export function packClip(caption: CallCaption, audio: ArrayBuffer) {
  const header = new TextEncoder().encode(JSON.stringify(caption));
  const packet = new Uint8Array(4 + header.length + audio.byteLength);
  new DataView(packet.buffer).setUint32(0, header.length);
  packet.set(header, 4);
  packet.set(new Uint8Array(audio), 4 + header.length);
  return packet.buffer;
}

export function unpackClip(packet: ArrayBuffer) {
  const length = new DataView(packet).getUint32(0);
  const header = new TextDecoder().decode(new Uint8Array(packet, 4, length));
  const caption: CallCaption = JSON.parse(header);
  return { caption, audio: packet.slice(4 + length) };
}

// Leave extra space after hearing an example. A network wait counts toward
// the pause, so a cold speech container doesn't add a second delay.
export function pauseMs(previous: CallCaption, next: CallCaption) {
  return previous.example ? 950 : next.example ? 650 : 260;
}
