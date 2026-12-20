// Verifies the Cloudflare Access JWT on each request. Access already blocks anyone who isn't
// allowed at the edge; checking the token here as well means a missing or misconfigured Access
// application fails closed instead of leaving OpenCode open to the Internet.
// https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/

export type AccessResult =
  | { ok: true; email: string | undefined }
  | { ok: false; status: 403 | 503; reason: string };

type AccessEnv = { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string };

const KEY_TTL_MS = 60 * 60 * 1000;
const REFETCH_AFTER_MS = 60 * 1000;

let keyCache: { team: string; keys: Map<string, CryptoKey>; fetchedAt: number } | undefined;

export async function verifyAccess(request: Request, env: AccessEnv): Promise<AccessResult> {
  const team = normalizeTeam(env.ACCESS_TEAM_DOMAIN);
  const audience = env.ACCESS_AUD?.trim();
  if (!team || !audience) {
    return { ok: false, status: 503, reason: "Cloudflare Access is not configured for this Worker" };
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return { ok: false, status: 403, reason: "Missing Cloudflare Access token" };

  const [encodedHeader = "", encodedPayload = "", encodedSignature = ""] = token.split(".");
  const header = decodeJson(encodedHeader);
  const payload = decodeJson(encodedPayload);
  if (!header || !payload || header.alg !== "RS256" || typeof header.kid !== "string") {
    return { ok: false, status: 403, reason: "Malformed Cloudflare Access token" };
  }

  const key = await signingKey(team, header.kid);
  const signature = decodeBase64Url(encodedSignature);
  const valid =
    key !== undefined &&
    signature !== undefined &&
    (await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      signature,
      new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
    ));
  if (!valid) return { ok: false, status: 403, reason: "Invalid Cloudflare Access token" };

  const now = Date.now() / 1000;
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (
    typeof payload.exp !== "number" ||
    payload.exp < now ||
    (typeof payload.nbf === "number" && payload.nbf > now + 60) ||
    payload.iss !== `https://${team}` ||
    !audiences.includes(audience)
  ) {
    return { ok: false, status: 403, reason: "Cloudflare Access token is expired or not for this app" };
  }
  return { ok: true, email: typeof payload.email === "string" ? payload.email : undefined };
}

async function signingKey(team: string, kid: string): Promise<CryptoKey | undefined> {
  const now = Date.now();
  const fresh = keyCache?.team === team && now - keyCache.fetchedAt < KEY_TTL_MS;
  if (fresh && keyCache?.keys.has(kid)) return keyCache.keys.get(kid);
  // Unknown key id: Access may have rotated its keys. Refetch, but not more than once a minute.
  if (fresh && keyCache && now - keyCache.fetchedAt < REFETCH_AFTER_MS) return undefined;

  const response = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error(`Fetching Access certs failed: ${response.status}`);
  const { keys = [] } = (await response.json()) as { keys?: (JsonWebKey & { kid?: string })[] };
  const imported = new Map<string, CryptoKey>();
  for (const jwk of keys) {
    if (!jwk.kid || jwk.kty !== "RSA") continue;
    imported.set(
      jwk.kid,
      await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      ),
    );
  }
  keyCache = { team, keys: imported, fetchedAt: now };
  return imported.get(kid);
}

// Accepts "team.cloudflareaccess.com", "https://team.cloudflareaccess.com/" or just "team".
function normalizeTeam(value: string | undefined): string | undefined {
  const team = value?.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!team) return undefined;
  return team.includes(".") ? team : `${team}.cloudflareaccess.com`;
}

function decodeJson(segment: string): Record<string, unknown> | undefined {
  const bytes = decodeBase64Url(segment);
  if (!bytes) return undefined;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function decodeBase64Url(segment: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return undefined;
  }
}
