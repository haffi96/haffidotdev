/**
 * Draws frames on this machine's GPU and saves them as images.
 *   pnpm shoot <folder> '<json array of shots>' [--no-build] [--parity]
 * DIST=/some/folder builds there instead of dist, so that several can run at once.
 * Each shot is ShotOptions plus a `name`. A shot with `seconds` becomes a 60 fps video, which needs ffmpeg (or FFMPEG=/path/to/it).
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import type { ShotOptions } from "../src/play/messages.ts";

const began = performance.now();
const mark = (label: string) => process.env.TRACE && console.log(label, Math.round(performance.now() - began));
const [folder = "shots", json = "[]", ...flags] = process.argv.slice(2);
const shots = JSON.parse(json) as (ShotOptions & { name: string; seconds?: number })[];
const app = resolve(import.meta.dirname, "..");
const dist = resolve(app, process.env.DIST ?? "dist");
if (!flags.includes("--no-build")) {
  const built = spawnSync("pnpm", ["--silent", "exec", "vite", "build", "--logLevel", "warn", "--outDir", dist, "--emptyOutDir"], { cwd: app, stdio: "inherit" });
  if (built.status) process.exit(built.status);
}
mark("built");
if (flags.includes("--poses")) {
  for (const poses of ["Paddle", "Pop-up", "Carve", "Landing"] as const) {
    shots.push({ name: poses, poses, width: 768, height: 768, time: 1 });
  }
}
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((request, response) => {
  const path = new URL(request.url!, "http://x").pathname;
  const file = extname(path) ? path : "/index.html";
  try {
    const body = readFileSync(join(dist, file));
    response.setHeader("content-type", types[extname(file)] ?? "application/octet-stream").end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const { port } = server.address() as { port: number };
const profile = mkdtempSync(join(tmpdir(), "shoot-"));
const chrome = spawn(process.env.CHROME ?? "google-chrome", [
  // Without the basic store, Chrome waits 25 seconds for a desktop keyring that is not there.
  "--headless=new", "--no-first-run", "--password-store=basic", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  ...(process.platform === "linux" ? ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=vulkan"] : []),
  "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });

const stop = (code: number) => {
  chrome.kill();
  server.close();
  setTimeout(() => {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    process.exit(code);
  }, 300);
};
const timer = setTimeout(() => (console.error("Timed out."), stop(1)), Number(process.env.SHOOT_TIMEOUT ?? 60000));

const endpoint = await new Promise<string>((done) => {
  let text = "";
  chrome.stderr!.on("data", (chunk) => {
    text += chunk;
    const found = /DevTools listening on ws:\/\/([^/]+)/.exec(text);
    if (found) done(found[1]!);
  });
});
mark("chrome up");
type Tab = { type: string; webSocketDebuggerUrl: string };
let tab: Tab | undefined;
while (!tab) {
  const tabs = (await (await fetch(`http://${endpoint}/json`)).json()) as Tab[];
  tab = tabs.find((t) => t.type === "page");
}
const socket = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((done) => (socket.onopen = done));
mark("connected");
let id = 0;
const evaluate = (expression: string) => call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
const call = (method: string, params: object) =>
  new Promise<string>((done, fail) => {
    const mine = ++id;
    const listen = ({ data }: MessageEvent) => {
      const message = JSON.parse(String(data));
      if (message.id !== mine) return;
      socket.removeEventListener("message", listen);
      const { result, exceptionDetails } = message.result ?? {};
      if (exceptionDetails) fail(new Error(exceptionDetails.exception?.description ?? exceptionDetails.text));
      else done(result?.value);
    };
    socket.addEventListener("message", listen);
    socket.send(JSON.stringify({ id: mine, method, params }));
  });

mkdirSync(folder, { recursive: true });
let failed = 0;
try {
  socket.addEventListener("message", ({ data }) => {
    const { method, params } = JSON.parse(String(data));
    if (method === "Target.attachedToTarget") socket.send(JSON.stringify({ id: ++id, sessionId: params.sessionId, method: "Runtime.enable" }));
    if (method === "Runtime.consoleAPICalled" && params.type === "error") console.error(...params.args.map((a: { value?: unknown }) => a.value));
  });
  // Shaders compile in the worker, whose console is separate from the page's.
  await call("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await call("Runtime.enable", {});
  await call("Page.navigate", { url: `http://127.0.0.1:${port}/lab` });
  while ((await evaluate("location.pathname").catch(() => "")) !== "/lab") await new Promise((done) => setTimeout(done, 20));
  await evaluate(`new Promise(r => { const t = setInterval(() => window.lab && (clearInterval(t), r()), 20) })`);
  mark("page ready");
  if (flags.includes("--parity")) {
    const results = JSON.parse(await evaluate("parity()")) as { worstMm: number }[];
    console.log("CPU and GPU wave:", results);
    if (results.some((r) => r.worstMm > 20)) failed++;
  }
  for (const { name, seconds, ...options } of shots) {
    try {
      if (seconds) {
        const out = join(folder, `${name}.mp4`);
        const encoder = spawn(process.env.FFMPEG ?? "ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", "60", "-i", "-",
          "-c:v", "libx264", "-preset", "fast", "-crf", process.env.CRF ?? "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { stdio: ["pipe", "inherit", "inherit"] });
        const closed = new Promise<number | null>((done, fail) => encoder.on("close", done).on("error", fail));
        const gpu: number[] = [];
        for (let i = 0; i < seconds * 60; i++) {
          const { png, errors, gpuMs } = JSON.parse(await evaluate(`film(${i ? "" : JSON.stringify(options)})`));
          if (errors.length) throw new Error(errors[0]);
          gpu.push(gpuMs);
          if (!encoder.stdin.write(Buffer.from(png, "base64"))) await new Promise((done) => encoder.stdin.once("drain", done));
        }
        encoder.stdin.end();
        if (await closed) throw new Error("ffmpeg failed");
        console.log(out, `GPU ${(gpu.reduce((a, b) => a + b) / gpu.length).toFixed(2)} ms, worst ${Math.max(...gpu).toFixed(2)} ms`);
        continue;
      }
      const { png, errors, ...rest } = JSON.parse(await evaluate(`lab(${JSON.stringify(options)})`));
      writeFileSync(join(folder, `${name}.png`), Buffer.from(png, "base64"));
      const round = (_: string, v: unknown) => (typeof v === "number" ? Math.round(v * 100) / 100 : v);
      console.log(name, JSON.stringify(rest, round), ...new Set(errors));
      failed += errors.length;
    } catch (error) {
      failed++;
      console.error(name, String(error).slice(0, 3000));
    }
  }
} finally {
  clearTimeout(timer);
  mark("done");
  stop(failed ? 1 : 0);
}
