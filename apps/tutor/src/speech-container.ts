import { DurableObject } from "cloudflare:workers";
import { defaultVoices, isExampleVoice } from "./example-voices";
import { isLanguage } from "./languages";
import { SpeechPool } from "./speech-pool";

// Both calls and manual playback enter through the same named object. The second
// object owns an independent process and receives only a validated speech request.
export class Speech extends DurableObject<{ SPEECH: DurableObjectNamespace<Speech> }> {
  private pool = new SpeechPool();
  private ready = false;
  private lastTouch = 0;

  private async start(forceCheck = false, image: "voice" | "practice" = "voice") {
    const container = this.ctx.container!;
    const cold = !container.running;
    if (cold) {
      this.ready = false;
      container.start({
        image: container.images[image]!,
        instance: { vcpu: 1, memoryMib: 3072, diskMb: 2000 },
        enableInternet: false,
      });
    }
    const now = Date.now();
    if (cold || forceCheck || now - this.lastTouch > 30_000) {
      this.lastTouch = now;
      if (this.ready && !forceCheck) this.ctx.waitUntil(container.setInactivityTimeout(120_000));
      else await container.setInactivityTimeout(120_000);
    }
    if (this.ready && !forceCheck) return;
    const port = container.getTcpPort(8080);
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      try {
        const health = await port.fetch("http://container/health", {
          signal: AbortSignal.timeout(1000),
        });
        await health.body?.cancel();
        if (health.ok) {
          this.ready = true;
          return;
        }
      } catch {
        // A cold start can report running before the HTTP server is listening.
      }
      await scheduler.wait(150);
    }
    throw new Error("Voice container unavailable");
  }

  override async fetch(request: Request): Promise<Response> {
    // Only reachable through the private binding, never the public Worker router.
    const path = new URL(request.url).pathname;
    // A separate named object runs the recognizer outside the synthesis queue.
    if (path === "/practice") return this.render(await request.arrayBuffer(), path);
    if (path === "/warm") {
      this.ctx.waitUntil(
        this.start()
          .then(() =>
            this.ctx.container!.getTcpPort(8080).fetch("http://container/warm", {
              method: "POST",
              signal: AbortSignal.timeout(5000),
            }),
          )
          .then((res) => res.body?.cancel())
          .catch(() => {}),
      );
      return new Response(null, { status: 204 });
    }
    const body = await request.text();
    if (path === "/audition" || path === "/ipa") return this.render(body, path);
    if (path === "/render") return this.render(body);
    const job = this.pool.run(request.signal, (slot) => {
      if (slot === "primary") return this.render(body);
      return this.env.SPEECH.getByName("tutor-overflow").fetch("https://speech.internal/render", {
        method: "POST",
        body,
      });
    });
    // Once inference starts, retain its slot even if the caller stops playback.
    this.ctx.waitUntil(job);
    return (await job) ?? new Response(null, { status: 503, headers: { "Retry-After": "2" } });
  }

  private async render(body: string | ArrayBuffer, path = "/speak") {
    let reply: Response;
    for (let attempt = 0; ; attempt++) {
      await this.start(attempt > 0, path === "/practice" ? "practice" : "voice");
      try {
        reply = await this.ctx.container!.getTcpPort(8080).fetch("http://container" + path, {
          method: "POST",
          body,
          signal: AbortSignal.timeout(35_000),
        });
        break;
      } catch (error) {
        this.ready = false;
        const timedOut =
          error instanceof DOMException &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        if (timedOut || attempt > 0) throw error;
      }
    }
    if (!reply.ok) return new Response(null, { status: reply.status });
    if (path === "/ipa" || path === "/practice") return new Response(reply.body);
    const headers = new Headers({ "Content-Type": "audio/wav" });
    if (path === "/audition") headers.set("X-USD", "0");
    const starts = reply.headers.get("X-Word-Starts");
    if (starts) headers.set("X-Word-Starts", starts);
    return new Response(reply.body, { headers });
  }
}

export async function speak(request: Request, speech: DurableObjectNamespace<Speech>) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const size = Number(request.headers.get("Content-Length"));
  if (!size || size > 4096 || !request.headers.get("Content-Type")?.startsWith("application/json"))
    return new Response(null, { status: 400 });
  const data = await request
    .json<{ language?: unknown; phrase?: unknown; slow?: unknown; voice?: unknown }>()
    .catch(() => null);
  if (
    typeof data?.language !== "string" ||
    !isLanguage(data.language) ||
    typeof data.phrase !== "string" ||
    data.phrase.length > 300 ||
    !/\p{L}/u.test(data.phrase) ||
    typeof data.slow !== "boolean"
  )
    return new Response(null, { status: 400 });
  const { language, phrase, slow } = data;
  const voice = data.voice === undefined ? defaultVoices[language] : data.voice;
  if (!isExampleVoice(language, voice)) return new Response(null, { status: 400 });
  return speech.getByName("tutor").fetch("https://speech.internal/speak", {
    method: "POST",
    signal: request.signal,
    body: JSON.stringify({ language, phrase, slow, voice }),
  });
}
