import { Buffer } from "node:buffer";
import { localModels } from "./models.mjs";

const inworld = ["Hades", "Selene", "Dominus", "Dennis", "Pixie", "Ashley", "Marcus", "Luna"];
const eleven = ["JBFqnCBsd6RMkjVDRZzb", "EXAVITQu4vr4xnSDxMaL", "pNInz6obpgDQGcFmaJgB"];
const gemini = ["Charon", "Kore", "Fenrir", "Puck", "Aoede", "Orus", "Leda", "Zephyr"];
const keys = {
  ElevenLabs: "ELEVENLABS_API_KEY",
  Inworld: "INWORLD_API_KEY",
  OpenCode: "OPENCODE_API_KEY",
};

// USD per million characters. Console reports actual costs in its final SSE event.
const hosted = [
  ["Cloudflare", "inworld/tts-2", "Inworld TTS-2", inworld, 25, true],
  ["Inworld", "inworld-tts-2", "TTS-2", inworld, 20, true],
  ["Inworld", "inworld-tts-2-flash", "TTS-2 Flash", inworld, 15, true],
  ["ElevenLabs", "eleven_v4", "Eleven v4", eleven, 80, true],
  ["ElevenLabs", "eleven_v4_turbo", "Eleven v4 Turbo", eleven, 40, false],
  [
    "OpenCode",
    "kokoro-82m",
    "Kokoro 82M",
    ["am_onyx", "af_heart", "am_fenrir", "bf_emma", "bm_george"],
    0.99,
  ],
  ["OpenCode", "gemini-3.8-flash-tts", "Gemini Flash", gemini],
  ["OpenCode", "gemini-3.8-flash-lite-tts", "Gemini Flash Lite", gemini],
  ["OpenCode", "grok-voice-tts-1.0", "Grok Voice", ["eve", "ara", "rex", "sal", "leo"], 15],
  ["OpenCode", "voxtral-tts-3", "Voxtral TTS 3", ["en_paul_neutral"], 13],
  ["OpenCode", "sonic-3", "Sonic 3", ["helpful woman"], 65],
].map(([provider, id, name, voices, rate, ipa]) => ({ provider, id, name, voices, rate, ipa }));

export function catalogue(env, existsSync) {
  return [
    ...localModels(existsSync).map((m) => ({
      ...m,
      provider: "Local",
      rate: 0,
      ipa: ["paola", "kokoro"].includes(m.id),
      missing:
        m.installed === false ? (m.language ? "pnpm voices" : "pnpm playground:voices") : undefined,
    })),
    ...hosted.map((m) => ({
      ...m,
      missing: keys[m.provider] && !env[keys[m.provider]] ? keys[m.provider] : undefined,
    })),
  ];
}

export class ProviderError extends Error {}
async function request(url, headers, body) {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
    redirect: "manual",
  });
  if (!response.ok) {
    const reason =
      {
        400: "Check voice and phrase",
        401: "Check key and credits",
        402: "Insufficient balance",
        403: "Check key permissions",
        404: "Voice or model unavailable",
        422: "Invalid voice or phrase",
        429: "Rate limited or out of credits",
      }[response.status] ?? "Provider unavailable";
    throw new ProviderError(reason + " (" + response.status + ")");
  }
  return response;
}

export async function accountVoices(env) {
  const response = await request("https://api.elevenlabs.io/v2/voices?page_size=100", {
    "xi-api-key": env.ELEVENLABS_API_KEY,
  });
  return (await response.json()).voices.map(({ voice_id, name }) => ({ id: voice_id, name }));
}

export async function hostedAudio(model, { voice, text, ipa }, env, run) {
  const key = env[keys[model.provider]];
  const input =
    model.ipa && ipa
      ? ipa
          .trim()
          .split(/\s+/)
          .map((word) => "/" + word + "/")
          .join(" ")
      : text;
  let cost = (model.rate * Array.from(input).length) / 1e6;
  if (model.provider === "Cloudflare") {
    try {
      const { audio } = await run(model.id, {
        text: input,
        voice_id: voice,
        output_format: "mp3",
        timestamp_type: "none",
        temperature: 1,
      });
      if (typeof audio !== "string" || new URL(audio).protocol !== "https:")
        throw Error("Missing audio URL");
      const response = await fetch(audio, { redirect: "manual", signal: AbortSignal.timeout(30000) });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("audio/"))
        throw Error("Invalid audio");
      return { audio: Buffer.from(await response.arrayBuffer()), cost };
    } catch {
      throw new ProviderError(
        "Cloudflare request failed. Check Wrangler login, AI Gateway credits and voice.",
      );
    }
  }
  if (model.provider === "ElevenLabs") {
    const response = await request(
      "https://api.elevenlabs.io/v1/text-to-speech/" + voice,
      { "xi-api-key": key },
      { text: input, model_id: model.id },
    );
    if (!response.headers.get("content-type")?.startsWith("audio/")) throw Error("Invalid audio");
    return { audio: Buffer.from(await response.arrayBuffer()), cost };
  }
  if (model.provider === "Inworld") {
    const response = await request(
      "https://api.inworld.ai/tts/v1/voice",
      { Authorization: "Basic " + key },
      { text: input, voiceId: voice, modelId: model.id, audioConfig: { audioEncoding: "MP3" } },
    );
    return { audio: Buffer.from((await response.json()).audioContent, "base64"), cost };
  }
  const format = model.id.startsWith("gemini") ? "wav" : "mp3";
  const response = await request(
    "https://opencode.ai/inference/openai/v1/audio/speech",
    { Authorization: "Bearer " + key },
    { model: model.id, input, voice, stream_format: "sse", response_format: format },
  );
  const parts = [];
  let done = false;
  for (const line of (await response.text()).split(/\r?\n/)) {
    if (!line.startsWith("data:") || line.slice(5).trim() === "[DONE]") continue;
    const event = JSON.parse(line.slice(5));
    if (event.type === "speech.audio.delta") parts.push(Buffer.from(event.audio, "base64"));
    if (event.type === "speech.audio.done") {
      done = true;
      cost = event.usage?.cost ?? cost;
    }
  }
  if (!done) throw Error("Incomplete audio");
  return { audio: Buffer.concat(parts), cost, format };
}
