import { DurableObject } from "cloudflare:workers";
import { isLanguage } from "./languages";

// A single named object owns the private speech process. No credentials or history
// are forwarded to the container, and the image includes all the weights it needs.
export class Speech extends DurableObject {
  private starting?: Promise<void>;

  private async start() {
    const container = this.ctx.container!;
    if (!container.running) {
      container.start({
        image: container.images.voice!,
        instance: { vcpu: 1, memoryMib: 3072, diskMb: 2000 },
        enableInternet: false,
      });
    }
    await container.setInactivityTimeout(120_000);
    const port = container.getTcpPort(8080);
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      try {
        const health = await port.fetch("http://container/health", {
          signal: AbortSignal.timeout(1000),
        });
        await health.body?.cancel();
        if (health.ok) return;
      } catch {
        // A cold start can report running before the HTTP server is listening.
      }
      await scheduler.wait(250);
    }
    throw new Error("Voice container unavailable");
  }

  override async fetch(request: Request) {
    this.starting ??= this.start().finally(() => {
      this.starting = undefined;
    });
    await this.starting;
    // Never retry an inference. The browser offers a local voice if the request fails.
    const reply = await this.ctx.container!.getTcpPort(8080).fetch("http://container/speak", {
      method: "POST",
      body: await request.text(),
      signal: AbortSignal.timeout(35_000),
    });
    if (!reply.ok) return new Response(null, { status: reply.status });
    return new Response(reply.body, { headers: { "Content-Type": "audio/wav" } });
  }
}

export async function speak(request: Request, speech: DurableObjectNamespace<Speech>) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const size = Number(request.headers.get("Content-Length"));
  if (!size || size > 4096 || !request.headers.get("Content-Type")?.startsWith("application/json"))
    return new Response(null, { status: 400 });
  const data = await request
    .json<{ language?: unknown; phrase?: unknown; slow?: unknown }>()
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
  return speech.getByName("tutor").fetch("https://speech.internal/speak", {
    method: "POST",
    body: JSON.stringify({ language, phrase, slow }),
  });
}
