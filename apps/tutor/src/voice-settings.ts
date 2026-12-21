import type { Env } from "./index";
import { login, redirect, session } from "../playground/access.mjs";
import { catalogue } from "../playground/providers.mjs";
import { voiceRequest } from "../playground/api.mjs";

const root = "/settings/voices";
const missing = () => new Response("Not found", { status: 404 });
const denied = () => new Response("Sign in to voice settings.", { status: 403 });

function signIn(retry = false) {
  return new Response(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/icon.svg"><title>Voice settings · Lingua</title><link rel="stylesheet" href="${root}/style.css"></head>
<body><header><div><a href="/">Lingua</a><span>Private settings</span></div></header>
<main class="sign-in"><h1>Voice playground</h1>
<p>Enter the owner passcode to compare voices and generate audio.</p>
<form action="${root}/login" method="post">
<fieldset><label for="password">Passcode</label>
<input required id="password" name="password" type="password" autocomplete="current-password" maxlength="128">
${retry ? '<p role="alert">That passcode didn’t match. Try again.</p>' : ""}
<button id="generate">Unlock voices</button></fieldset></form>
<a href="/">Back to lessons</a></main></body></html>`,
    {
      status: retry ? 401 : 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    },
  );
}

export async function voiceSettings(request: Request, env: Env) {
  const url = new URL(request.url);
  const secret = env.VOICE_LAB_PASSWORD;
  if (!secret || secret.length < 32 || url.protocol !== "https:") return missing();
  const path = url.pathname.slice(root.length);
  const get = request.method === "GET";
  const asset = (name: string) => env.ASSETS.fetch(new URL("/voice-lab/" + name, url));
  if (get && path === "/style.css") return asset("style.css");
  if (!get && (request.method !== "POST" || request.headers.get("Origin") !== url.origin))
    return denied();
  const size = Number(request.headers.get("Content-Length"));
  if (!get && (!size || size > 4096)) return new Response("Invalid size", { status: 413 });
  const key = "voices:" + (request.headers.get("CF-Connecting-IP") ?? "local");
  if (!get && path === "/login") {
    if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded"))
      return denied();
    if (!(await env.CALL_LIMIT.limit({ key })).success)
      return new Response("Try again in a minute.", { status: 429 });
    const password = new URLSearchParams(await request.text()).get("password");
    return login(url.origin, secret, password) ?? signIn(true);
  }
  if (!session(request, secret)) return get && !path ? signIn() : denied();
  if (get && !path) return asset("");
  if (get && path === "/client.js") return asset("client.js");
  if (get && path === "/models") return Response.json(catalogue(env));
  if (!get && path === "/logout") return redirect();
  if (get || !["/render", "/ipa", "/voices"].includes(path)) return missing();
  if (request.headers.get("Content-Type") !== "application/json") return denied();
  if (!(await env.VOICE_LIMIT.limit({ key })).success)
    return new Response("Try again in a minute.", { status: 429 });
  const data = await request.json().catch(() => null);
  return voiceRequest(
    path,
    data,
    catalogue(env),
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
