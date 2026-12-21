import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { voiceRequest } from "./api.mjs";
import { localAudio, pronunciation } from "./local.mjs";
import { catalogue } from "./providers.mjs";
// Open the Wrangler session only for an explicitly selected Cloudflare clip.
let platform;
async function cloudflareSpeech(model, options) {
  const { getPlatformProxy } = await import("wrangler");
  platform ??= await getPlatformProxy({
    configPath: "playground/wrangler.jsonc",
    envFiles: [],
    persist: false,
  });
  return platform.env.AI.run(model, options);
}

export async function playground(env) {
  const models = catalogue(env, existsSync);
  const client = await build({ entryPoints: ["playground/client.ts"], bundle: true, write: false });
  const assets = new Map([
    ["/", ["text/html", await readFile("playground/index.html")]],
    ["/style.css", ["text/css", await readFile("playground/style.css")]],
    ["/client.js", ["text/javascript", client.outputFiles[0].contents]],
    ["/models", ["application/json", JSON.stringify(models)]],
  ]);
  let busy = false;
  return createServer(async (req, res) => {
    const host = "127.0.0.1:" + req.socket.localPort;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; media-src blob:; frame-ancestors 'none'; base-uri 'none'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    const fail = (status, message) =>
      res.writeHead(status, { "Content-Type": "text/plain" }).end(message);
    if (req.headers.host !== host) return fail(403, "Loopback only");
    const asset = assets.get(req.url);
    if (req.method === "GET" && asset)
      return res.writeHead(200, { "Content-Type": asset[0] + "; charset=utf-8" }).end(asset[1]);
    if (req.method !== "POST" || !["/voices", "/render", "/ipa"].includes(req.url))
      return fail(404, "Not found");
    if (req.headers.origin !== "http://" + host || req.headers["content-type"] !== "application/json")
      return fail(403, "Same origin required");
    if (busy) return fail(429, "A clip is already in progress");
    if (!(Number(req.headers["content-length"]) <= 8192)) return fail(413, "Request too large");
    busy = true;
    try {
      const parts = [];
      for await (const part of req) parts.push(part);
      const data = JSON.parse(Buffer.concat(parts).toString());
      const reply = await voiceRequest(
        req.url,
        data,
        models,
        env,
        cloudflareSpeech,
        async (path, data) =>
          path === "/ipa"
            ? new Response(await pronunciation(data.language, data.text))
            : new Response(await localAudio(data), {
                headers: { "Content-Type": "audio/wav", "X-USD": "0" },
              }),
      );
      res
        .writeHead(reply.status, Object.fromEntries(reply.headers))
        .end(Buffer.from(await reply.arrayBuffer()));
    } catch {
      fail(400, "Invalid request");
    } finally {
      busy = false;
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = await readFile(".dev.vars", "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  const app = await playground({ ...process.env, ...parseEnv(local) });
  app.listen(Number(process.env.PLAYGROUND_PORT ?? 8791), "127.0.0.1", () => {
    console.log("Scribe voice playground • http://127.0.0.1:" + app.address().port);
  });
}
