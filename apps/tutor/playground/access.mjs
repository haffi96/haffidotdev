import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";

const cookie = "__Host-scribe-voices";
const lifetime = 8 * 60 * 60;
const seconds = () => Math.floor(Date.now() / 1000);
const sign = (key, origin, expires) =>
  createHmac("sha256", key)
    .update("scribe-voices/" + origin + "/" + expires)
    .digest("base64url");
const equal = (a, b) =>
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function session(request, key) {
  const value = request.headers
    .get("Cookie")
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(cookie + "="))
    ?.slice(cookie.length + 1);
  const match = value?.match(/^(\d{10})\.([\w-]{43})$/);
  return (
    !!match &&
    Number(match[1]) > seconds() &&
    equal(sign(key, new URL(request.url).origin, match[1]), match[2])
  );
}

export function login(origin, key, password) {
  if (typeof password !== "string" || !equal(key, password)) return null;
  const expires = seconds() + lifetime;
  return redirect(expires + "." + sign(key, origin, expires), lifetime);
}

export function redirect(value = "", age = 0) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: "/settings/voices",
      "Set-Cookie": cookie + "=" + value + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=" + age,
    },
  });
}
