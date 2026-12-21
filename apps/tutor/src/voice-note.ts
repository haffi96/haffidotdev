import type { Message } from "./languages";

// A saved user message alone is not proof that the tutor finished a reply.
export function hasVoiceReply(history: Message[], id: string) {
  return history.some(
    (message, i) =>
      message.role === "user" && message.voice?.id === id && history[i + 1]?.role === "assistant",
  );
}

// Mono 16 kHz PCM gives both speech models and the player the same recording.
export const sampleRate = 16000;
export const maxSamples = sampleRate * 90;

export function noteDuration(bytes: number) {
  return (bytes - 44) / (sampleRate * 2);
}

export function wavHeader(samples: number) {
  const bytes = new Uint8Array(44);
  const view = new DataView(bytes.buffer);
  const label = (offset: number, text: string) => bytes.set(new TextEncoder().encode(text), offset);
  label(0, "RIFF");
  view.setUint32(4, samples * 2 + 36, true);
  label(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  label(36, "data");
  view.setUint32(40, samples * 2, true);
  return bytes;
}

export function encodeNote(samples: Float32Array) {
  const length = Math.min(samples.length, maxSamples);
  const bytes = new Uint8Array(44 + length * 2);
  bytes.set(wavHeader(length));
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < length; i++)
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i]!)) * 32767, true);
  return bytes;
}

export function validNote(bytes: Uint8Array) {
  const count = (bytes.length - 44) / 2;
  return (
    Number.isInteger(count) &&
    count > 0 &&
    count <= maxSamples &&
    wavHeader(count).every((value, i) => bytes[i] === value)
  );
}
