import type { Env } from "./index";
import { login, redirect, session } from "../playground/access.mjs";
import { catalogue } from "../playground/providers.mjs";
import { voiceRequest } from "../playground/api.mjs";

const root = "/settings/voices";
const missing = () => new Response("Not found", { status: 404 });
const denied = () => new Response("Unlock paid voices in settings.", { status: 403 });

function configured(url: URL, secret?: string): secret is string {
  return url.protocol === "https:" && !!secret && secret.length >= 32;
}

export function paidVoices(request: Request, env: Env) {
  const secret = env.VOICE_LAB_PASSWORD;
  return configured(new URL(request.url), secret) && session(request, secret);
}

export async function voiceSettings(request: Request, env: Env) {
  const url = new URL(request.url);
  const secret = env.VOICE_LAB_PASSWORD;
  const owner = paidVoices(request, env);
  const path = url.pathname.slice(root.length);
  const get = request.method === "GET";
  const asset = (name: string) => env.ASSETS.fetch(new URL("/voice-lab/" + name, url));
  if (get && path === "/style.css") return asset("style.css");
  if (!get && (request.method !== "POST" || request.headers.get("Origin") !== url.origin))
    return denied();
  const size = Number(request.headers.get("Content-Length"));
  if (!get && (!size || size > 4096)) return new Response("Invalid size", { status: 413 });
  const key = "voices:" + (request.headers.get("CF-Connecting-IP") ?? "local");
  if (get && !path) {
    const html = await asset("");
    if (!html.ok) return html;
    const access = owner ? "owner" : configured(url, secret) ? "locked" : "public";
    return new Response(
      (await html.text()).replace('data-access="public"', `data-access="${access}"`),
      {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      },
    );
  }
  if (get && path === "/client.js") return asset("client.js");
  if (!get && path === "/login") {
    if (!configured(url, secret)) return denied();
    if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded"))
      return denied();
    if (!(await env.CALL_LIMIT.limit({ key })).success)
      return new Response("Try again in a minute.", { status: 429 });
    const password = new URLSearchParams(await request.text()).get("password");
    return login(url.origin, secret, password) ?? denied();
  }
  // Use the same allowlist for discovery and synthesis, including token-priced models.
  const models = catalogue(env).filter(
    (model) => !model.missing && (owner || model.provider === "Local"),
  );
  if (get && path === "/models") return Response.json(models);
  if (path === "/voices" && !owner) return denied();
  if (!get && path === "/logout") return redirect();
  if (get || !["/render", "/ipa", "/voices"].includes(path)) return missing();
  if (request.headers.get("Content-Type") !== "application/json") return denied();
  if (!(await env.VOICE_LIMIT.limit({ key })).success)
    return new Response("Try again in a minute.", { status: 429 });
  const data = await request.json().catch(() => null);
  return voiceRequest(
    path,
    data,
    models,
    env,
    (model: string, options: Record<string, unknown>) => env.AI.run(model, options),
    async (route: string, body: unknown) => {
      const service = env.SPEECH.getByName("voice-playground");
      const response = await service.fetch(
        "https://speech.internal/" + (route === "/ipa" ? "ipa" : "audition"),
        { method: "POST", body: JSON.stringify(body) },
      );
      if (!response.ok)
        return new Response("Speech container busy or unavailable. Try again.", { status: 503 });
      return response;
    },
  );
}
