import { z } from "zod";
import { MODELS } from "./models";
import type { AgentSandbox, Repository } from "./sandbox";
import { renderPage } from "./ui";

export { Outbound } from "./outbound";
export { AgentSandbox } from "./sandbox";

const SANDBOX_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// Linux rejects a command argument of 128 KiB or more, including its NUL byte.
const MAX_PROMPT_BYTES = 128 * 1024 - 1;

const GITHUB_REPOSITORY = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/;

const MODEL_IDS = new Set(MODELS.map((model) => model.id));

const RepositoryRequest = z.object({
  url: z.string().regex(GITHUB_REPOSITORY, "Send a https://github.com/OWNER/REPOSITORY URL"),
  ref: z.string().min(1).max(200).optional(),
});

const TaskRequest = z.object({
  prompt: z.string().trim().min(1, "Send a prompt"),
  // Only models the pinned OpenCode in the image knows (src/models.ts).
  model: z
    .string()
    .refine((id) => MODEL_IDS.has(id), "Unknown model: pick one from the list")
    .optional(),
  // Clones this repository first unless the sandbox already holds it.
  repository: RepositoryRequest.optional(),
});

const PullRequestRequest = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(20_000).optional(),
  branch: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/, "Invalid branch name")
    .refine((name) => !name.includes("..") && !name.endsWith(".lock") && !name.endsWith("/"), "Invalid branch name")
    .optional(),
});

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/" && request.method === "GET") {
      return new Response(renderPage(env.MODEL), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy":
            "default-src 'none'; style-src 'self'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        },
      });
    }

    if (!url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    if (!(await isAuthorized(request, env))) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const match = /^\/api\/sandboxes\/([^/]+)(?:\/(repository|task|diff|pull-request|stop))?$/.exec(
      url.pathname,
    );
    if (!match) return Response.json({ error: "Not found" }, { status: 404 });
    const [, name = "", resource = ""] = match;
    if (!SANDBOX_NAME.test(name)) {
      return Response.json(
        { error: "The sandbox name must be 1-63 lowercase letters, digits, or hyphens" },
        { status: 400 },
      );
    }
    const sandbox = env.SANDBOX.getByName(name);
    const route = `${request.method} ${resource}`;

    try {
      switch (route) {
        case "GET ":
          return Response.json({
            repository: await sandbox.readRepository(),
            task: await sandbox.readTask(),
          });

        case "POST repository": {
          const body = RepositoryRequest.safeParse(await readJson(request));
          if (!body.success) return invalid(body.error);
          const result = await clone(sandbox, body.data);
          if (result === "busy") return Response.json({ error: "A task is running" }, { status: 409 });
          return Response.json(result, { status: result.exitCode === 0 ? 200 : 502 });
        }

        case "POST task": {
          const body = TaskRequest.safeParse(await readJson(request));
          if (!body.success) return invalid(body.error);
          if (new TextEncoder().encode(body.data.prompt).byteLength > MAX_PROMPT_BYTES) {
            return Response.json({ error: "Send a prompt smaller than 128 KiB" }, { status: 413 });
          }
          if (body.data.repository !== undefined) {
            const wanted = parseRepository(body.data.repository.url);
            const current = await sandbox.readRepository();
            if (current?.url !== wanted.url) {
              const cloned = await clone(sandbox, body.data.repository);
              if (cloned === "busy") return Response.json({ error: "A task is already running" }, { status: 409 });
              if (cloned.exitCode !== 0) return Response.json(cloned, { status: 502 });
            }
          }
          const started = await sandbox.startTask(body.data.prompt, body.data.model ?? env.MODEL);
          if (started === "busy") return Response.json({ error: "A task is already running" }, { status: 409 });
          if (started === "no-repository") {
            return Response.json({ error: "Clone a repository into this sandbox first" }, { status: 409 });
          }
          return Response.json({ state: "running" }, { status: 202 });
        }

        case "GET task":
          return Response.json(await sandbox.readTask());

        case "GET diff": {
          const result = await sandbox.readDiff();
          if (result.exitCode !== 0) return Response.json(result, { status: 502 });
          return new Response(result.stdout, { headers: { "content-type": "text/plain; charset=utf-8" } });
        }

        case "POST pull-request":
          return await openPullRequest(request, env, sandbox, name);

        case "POST stop":
          return Response.json(await sandbox.stop());

        default:
          return Response.json({ error: "Method not allowed" }, { status: 405 });
      }
    } catch (error) {
      console.error({ event: "sandbox.request.failed", route, error: describeError(error) });
      return Response.json({ error: "Sandbox request failed" }, { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;

function parseRepository(url: string): Omit<Repository, "base"> {
  const [, owner = "", name = ""] = GITHUB_REPOSITORY.exec(url) ?? [];
  return { url: `https://github.com/${owner}/${name}.git`, owner, name };
}

function clone(sandbox: DurableObjectStub<AgentSandbox>, request: z.infer<typeof RepositoryRequest>) {
  return sandbox.cloneRepository(parseRepository(request.url), request.ref);
}

async function openPullRequest(
  request: Request,
  env: Env,
  sandbox: DurableObjectStub<AgentSandbox>,
  sandboxName: string,
): Promise<Response> {
  if (!env.GITHUB_TOKEN) {
    return Response.json({ error: "Set the GITHUB_TOKEN secret to open pull requests" }, { status: 400 });
  }
  const body = PullRequestRequest.safeParse(await readJson(request));
  if (!body.success) return invalid(body.error);

  const branch = body.data.branch ?? `agent/${sandboxName}-${Date.now().toString(36)}`;
  const published = await sandbox.publish(branch, body.data.title);
  if (!published.ok) return Response.json({ error: published.error }, { status: published.status });

  const created = await createPullRequest(env.GITHUB_TOKEN, published.repository, {
    title: body.data.title,
    body: body.data.body ?? "Opened by agent-runner.",
    head: published.branch,
  });
  if (!created.ok) {
    return Response.json({ error: created.error, branch: published.branch }, { status: 502 });
  }
  return Response.json({ url: created.url, branch: published.branch }, { status: 201 });
}

async function createPullRequest(
  token: string,
  repository: Repository,
  pr: { title: string; body: string; head: string },
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const response = await fetch(
    `https://api.github.com/repos/${repository.owner}/${repository.name}/pulls`,
    {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "haffi-agent-runner",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ ...pr, base: repository.base }),
    },
  );
  const data = (await response.json().catch(() => null)) as { html_url?: string; message?: string } | null;
  if (!response.ok || !data?.html_url) {
    return { ok: false, error: `GitHub returned ${response.status}: ${data?.message ?? "unknown error"}` };
  }
  return { ok: true, url: data.html_url };
}

// Bearer token checked in constant time. Checked before anything can wake a container.
async function isAuthorized(request: Request, env: Env): Promise<boolean> {
  if (!env.RUNNER_TOKEN) return false;
  const header = request.headers.get("Authorization");
  if (!header?.startsWith("Bearer ")) return false;
  const encoder = new TextEncoder();
  const [given, expected] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(header.slice("Bearer ".length).trim())),
    crypto.subtle.digest("SHA-256", encoder.encode(env.RUNNER_TOKEN)),
  ]);
  return crypto.subtle.timingSafeEqual(given, expected);
}

function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => null);
}

function invalid(error: z.ZodError): Response {
  return Response.json({ error: error.issues.map((issue) => issue.message).join("; ") }, { status: 400 });
}

// Structured logs drop an Error's message and stack because they are not enumerable.
function describeError(error: unknown): string {
  return error instanceof Error && error.stack !== undefined ? error.stack : String(error);
}
