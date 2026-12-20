import { WorkerEntrypoint } from "cloudflare:workers";

// OpenCode's inference API: /inference/* serves the free models, /inference/go/* the Go plan.
// OpenCode sends `Authorization: Bearer <OPENCODE_API_KEY>`. Inside the sandbox that key is a
// placeholder: the real one is added here, or "public" (OpenCode's keyless free access) when
// no key is set.
const OPENCODE_HOST = "opencode.ai";
const OPENCODE_INFERENCE_PATH = "/inference/";

const GITHUB_HOST = "github.com";

// Every HTTP and HTTPS request from the sandbox arrives here (see AgentSandbox.#setUp).
// Secrets live in the Worker and are added on the way out, so the agent never sees them.
// Each allowed host is also a way for data to leave the sandbox: keep the list short.
export class Outbound extends WorkerEntrypoint<Env> {
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // The Worker fetches with the scheme the container used. Plain HTTP would send
    // the injected credentials unencrypted.
    if (url.protocol !== "https:") {
      return deny(`${url.hostname} is reachable only over HTTPS`);
    }

    if (url.hostname === OPENCODE_HOST && url.pathname.startsWith(OPENCODE_INFERENCE_PATH)) {
      const headers = new Headers(request.headers);
      headers.set("Authorization", `Bearer ${this.env.OPENCODE_API_KEY || "public"}`);
      return fetch(new Request(request, { headers }));
    }

    if (url.hostname === GITHUB_HOST) {
      // Git over HTTPS. With a token, private clones and pushes work too; scope the token
      // to the repositories the agent should touch.
      const headers = new Headers(request.headers);
      headers.delete("Authorization");
      if (this.env.GITHUB_TOKEN) {
        headers.set("Authorization", `Basic ${btoa(`x-access-token:${this.env.GITHUB_TOKEN}`)}`);
      }
      return fetch(new Request(request, { headers }));
    }

    if (extraHosts(this.env).has(url.hostname)) {
      const headers = new Headers(request.headers);
      headers.delete("Authorization");
      return fetch(new Request(request, { headers }));
    }

    return deny(`${url.hostname} is not reachable from this sandbox`);
  }
}

function extraHosts(env: Env): Set<string> {
  return new Set(
    (env.EXTRA_ALLOWED_HOSTS ?? "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter((host) => host !== ""),
  );
}

function deny(message: string): Response {
  return new Response(`${message}\n`, { status: 403 });
}
