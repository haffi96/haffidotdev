import { isLanguage } from "../src/languages.ts";
import { accountVoices, hostedAudio, ProviderError } from "./providers.mjs";
const fail = (status, message) => new Response(message, { status });
export async function voiceRequest(path, data, models, env, run, local) {
  try {
    if (path === "/voices") {
      if (!env.ELEVENLABS_API_KEY) return fail(400, "Missing key");
      const voices = await accountVoices(env);
      return Response.json(voices);
    }
    const { id, language, text, voice, ipa = "" } = data ?? {};
    if (
      !isLanguage(language) ||
      typeof text !== "string" ||
      !/\p{L}/u.test(text) ||
      text.length > 300 ||
      typeof ipa !== "string" ||
      ipa.length > 480 ||
      /[\/\[\]<>]/.test(ipa)
    )
      return fail(400, "Check the phrase and enter plain IPA without slashes.");
    if (path === "/ipa") return await local(path, { language, text });
    const model = models.find((m) => m.id === id);
    if (
      !model ||
      model.missing ||
      (model.language && model.language !== language) ||
      typeof voice !== "string" ||
      !voice.trim() ||
      voice.length > 100 ||
      (model.provider === "Local" && !model.voices.includes(voice)) ||
      (model.provider === "ElevenLabs" && !/^[a-zA-Z0-9_-]+$/.test(voice))
    )
      return fail(400, "Check the model, voice and key.");
    if (model.provider === "Local") return await local(path, { id, language, text, voice, ipa });
    const { audio, format = "mp3", cost } = await hostedAudio(model, data, env, run);
    if (!audio?.length) throw Error("Empty audio");
    const headers = new Headers({ "Content-Type": format === "wav" ? "audio/wav" : "audio/mpeg" });
    if (Number.isFinite(cost)) headers.set("X-USD", String(cost));
    return new Response(audio, { headers });
  } catch (error) {
    if (error instanceof ProviderError) return fail(502, error.message);
    if (error instanceof SyntaxError) return fail(400, "Invalid JSON");
    return fail(502, "Generation failed. Check the connection, voice and phrase.");
  }
}
