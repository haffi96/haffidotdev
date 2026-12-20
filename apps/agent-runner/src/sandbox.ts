import { Files, SandboxFileError } from "@cloudflare/sandbox";
import { DurableObject } from "cloudflare:workers";
import { z } from "zod";

// Based on Cloudflare's "Build a coding agent runner" tutorial, switched to OpenCode with
// OpenCode Go: https://developers.cloudflare.com/sandbox/get-started/build-a-coding-agent-runner/

const WORKSPACE_DIR = "/workspace";
const REPOSITORY_DIR = `${WORKSPACE_DIR}/repo`;
// Outside the repository, so task files never show up in the diff.
const TASK_DIR = `${WORKSPACE_DIR}/task`;
const EVENTS_PATH = `${TASK_DIR}/stdout.log`;
const STDERR_PATH = `${TASK_DIR}/stderr.log`;
const EXIT_CODE_PATH = `${TASK_DIR}/exit-code`;
const PID_PATH = `${TASK_DIR}/pid`;

// Cloudflare stops the container this long after the Durable Object goes quiet.
const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000;
// While a task runs, an alarm checks it this often, which keeps the container running.
const TASK_CHECK_INTERVAL_MS = 60 * 1000;
const RECENT_EVENTS = 40;

const KEY_TASK = "task";
const KEY_REPOSITORY = "repository";

const INSTANCE_TYPES = [
  "lite",
  "basic",
  "standard-1",
  "standard-2",
  "standard-3",
  "standard-4",
] as const;
type InstanceType = (typeof INSTANCE_TYPES)[number];

const CA_PATH = "/etc/cloudflare/certs/cloudflare-containers-ca.crt";
// Containers re-signs HTTPS from the sandbox with this CA so Outbound can read it. The CA
// alone replaces the system trust store, which works because Outbound gets every request.
const TRUST_ENV = {
  NODE_EXTRA_CA_CERTS: CA_PATH,
  GIT_SSL_CAINFO: CA_PATH,
  CURL_CA_BUNDLE: CA_PATH,
  SSL_CERT_FILE: CA_PATH,
};

// Runs the command in its own process group with stdin closed (OpenCode waits on an open
// stdin), records its PID and boot ID when it starts and its exit code when it ends. Output
// goes to files: a piped process gets SIGPIPE once the request that started it ends.
const TASK_SCRIPT = `dir=$1; shift
setsid sh -c 'echo "$$ $(cat /proc/sys/kernel/random/boot_id)" >"$0/pid"; exec "$@"' \\
	"$dir" "$@" </dev/null >"$dir/stdout.log" 2>"$dir/stderr.log"
echo "$?" >"$dir/exit-code.tmp" && mv "$dir/exit-code.tmp" "$dir/exit-code"`;

// Succeeds while the recorded process runs and was started in this container instance.
const TASK_RUNNING_SCRIPT = `read -r pid boot <"$1" &&
	[ "$boot" = "$(cat /proc/sys/kernel/random/boot_id)" ] &&
	kill -0 "$pid"`;

// The OpenCode 1.19 `run --format json` events this runner reads. They come from the
// sandbox, so each line is validated before use.
const OpencodeEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), part: z.object({ text: z.string() }) }),
  z.object({
    type: z.literal("tool_use"),
    part: z.object({
      tool: z.string(),
      state: z
        .object({ status: z.string().optional(), title: z.string().optional() })
        .optional(),
    }),
  }),
  z.object({
    type: z.literal("step_finish"),
    part: z.object({ cost: z.number().optional() }),
  }),
  z.object({
    type: z.literal("error"),
    error: z.object({
      name: z.string(),
      data: z.object({ message: z.string().optional() }).optional(),
    }),
  }),
]);

export type TaskEvent = { kind: "text" | "tool" | "error"; text: string };

type TaskProgress = { steps: number; cost: number; recent: TaskEvent[] };

type StoredTask = { model: string; prompt: string; startedAt: number };

export type TaskStatus =
  | { state: "none" }
  | ({ state: "running" | "lost" } & Partial<StoredTask> & TaskProgress)
  | ({ state: "succeeded"; result: string } & Partial<StoredTask> & TaskProgress)
  | ({ state: "failed"; error: string } & Partial<StoredTask> & TaskProgress);

export type CommandResult = { exitCode: number; stdout: string; stderr: string };

export type Repository = { url: string; owner: string; name: string; base: string };

export type PublishResult =
  | { ok: true; repository: Repository; branch: string }
  | { ok: false; status: number; error: string };

export class AgentSandbox extends DurableObject<Env> {
  readonly #container: Container;
  readonly #files: Files;
  #setup: Promise<void> | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const container = ctx.container;
    if (container === undefined) throw new Error("No container is configured");
    this.#container = container;
    this.#files = new Files(container);
    // The inactivity timeout is not inherited by a new Durable Object instance.
    if (container.running) {
      void ctx.blockConcurrencyWhile(() =>
        container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS),
      );
    }
  }

  // Clones a GitHub repository, replacing any earlier clone in this sandbox.
  cloneRepository(
    repository: Omit<Repository, "base">,
    ref: string | undefined,
  ): Promise<CommandResult | "busy"> {
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.#ensureStarted();
      if ((await this.#taskStatus()).state === "running") return "busy";

      await this.#files.remove(REPOSITORY_DIR, { recursive: true, force: true });
      const branch = ref === undefined ? [] : ["--branch", ref];
      const clone = await this.#run(
        ["git", "clone", "--depth", "1", ...branch, "--", repository.url, REPOSITORY_DIR],
        WORKSPACE_DIR,
        TRUST_ENV,
      );
      if (clone.exitCode !== 0) {
        this.ctx.storage.kv.delete(KEY_REPOSITORY);
        return clone;
      }

      const head = await this.#run(["git", "rev-parse", "--abbrev-ref", "HEAD"], REPOSITORY_DIR, {});
      const stored: Repository = { ...repository, base: head.stdout.trim() || ref || "main" };
      this.ctx.storage.kv.put(KEY_REPOSITORY, stored);
      return clone;
    });
  }

  startTask(prompt: string, model: string): Promise<"started" | "busy" | "no-repository"> {
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.#ensureStarted();
      if (this.ctx.storage.kv.get(KEY_REPOSITORY) === undefined) return "no-repository";
      if ((await this.#taskStatus()).state === "running") return "busy";

      await this.#files.remove(TASK_DIR, { recursive: true, force: true });
      await this.#files.mkdir(TASK_DIR);

      await this.#container.exec(
        ["/bin/sh", "-c", TASK_SCRIPT, "agent", TASK_DIR, ...agentCommand(prompt, model)],
        {
          cwd: REPOSITORY_DIR,
          env: { ...TRUST_ENV, ...AGENT_ENV },
          stdout: "ignore",
          stderr: "ignore",
        },
      );

      const task: StoredTask = { model, prompt: prompt.slice(0, 500), startedAt: Date.now() };
      this.ctx.storage.kv.put(KEY_TASK, task);
      await this.ctx.storage.setAlarm(Date.now() + TASK_CHECK_INTERVAL_MS);
      return "started";
    });
  }

  override async alarm(): Promise<void> {
    if (!this.#container.running) return;
    if ((await this.#taskStatus()).state === "running") {
      await this.ctx.storage.setAlarm(Date.now() + TASK_CHECK_INTERVAL_MS);
    }
  }

  async readTask(): Promise<TaskStatus> {
    if (!this.#container.running) {
      const task = this.ctx.storage.kv.get<StoredTask>(KEY_TASK);
      return task === undefined ? { state: "none" } : { state: "lost", ...task, ...EMPTY_PROGRESS };
    }
    return this.#taskStatus();
  }

  async readRepository(): Promise<Repository | null> {
    if (!this.#container.running) return null;
    return this.ctx.storage.kv.get<Repository>(KEY_REPOSITORY) ?? null;
  }

  async readDiff(): Promise<CommandResult> {
    await this.#ensureStarted();
    if (this.ctx.storage.kv.get(KEY_REPOSITORY) === undefined) {
      return { exitCode: 1, stdout: "", stderr: "No repository is cloned in this sandbox" };
    }
    // --intent-to-add makes new files show up; HEAD also covers changes the agent staged.
    return this.#run(
      ["/bin/sh", "-c", "git add --intent-to-add . && git diff HEAD"],
      REPOSITORY_DIR,
      {},
    );
  }

  // Commits every change on a new branch and pushes it. The Worker opens the pull request,
  // so the GitHub API token never needs to reach the sandbox.
  publish(branch: string, message: string): Promise<PublishResult> {
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.#ensureStarted();
      const repository = this.ctx.storage.kv.get<Repository>(KEY_REPOSITORY);
      if (repository === undefined) {
        return { ok: false, status: 409, error: "No repository is cloned in this sandbox" };
      }
      if ((await this.#taskStatus()).state === "running") {
        return { ok: false, status: 409, error: "A task is still running" };
      }

      const env = { ...TRUST_ENV, ...this.#gitIdentity(), GIT_TERMINAL_PROMPT: "0" };
      const steps: string[][] = [
        ["git", "checkout", "-B", branch],
        ["git", "add", "--all"],
      ];
      for (const step of steps) {
        const result = await this.#run(step, REPOSITORY_DIR, env);
        if (result.exitCode !== 0) return failure(step, result);
      }

      const staged = await this.#run(["git", "diff", "--cached", "--quiet"], REPOSITORY_DIR, env);
      if (staged.exitCode === 0) return { ok: false, status: 409, error: "There are no changes to publish" };

      for (const step of [
        ["git", "commit", "--no-verify", "--message", message],
        ["git", "push", "--set-upstream", "origin", `${branch}:${branch}`],
      ]) {
        const result = await this.#run(step, REPOSITORY_DIR, env);
        if (result.exitCode !== 0) return failure(step, result);
      }
      return { ok: true, repository, branch };
    });
  }

  async stop(): Promise<{ stopped: boolean }> {
    if (!this.#container.running) return { stopped: false };
    await this.#container.destroy();
    await this.ctx.storage.deleteAlarm();
    this.ctx.storage.kv.delete(KEY_TASK);
    this.ctx.storage.kv.delete(KEY_REPOSITORY);
    this.#setup = undefined;
    return { stopped: true };
  }

  // Sets up each new container, and a running container after this Durable Object restarts
  // (a deploy restarts it, and outbound interception ends with the old instance).
  async #ensureStarted(): Promise<void> {
    if (this.#setup === undefined || !this.#container.running) {
      this.#setup = this.#setUp().catch((error: unknown) => {
        this.#setup = undefined;
        throw error;
      });
    }
    await this.#setup;
  }

  async #setUp(): Promise<void> {
    if (!this.#container.running) {
      // The container disk starts empty: forget what the previous one held.
      this.ctx.storage.kv.delete(KEY_TASK);
      this.ctx.storage.kv.delete(KEY_REPOSITORY);
      const image = this.#container.images.agent;
      if (image === undefined) throw new Error("Container image 'agent' is not configured");
      this.#container.start({
        image,
        instance: this.#instanceType(),
        // No direct Internet: every request goes through Outbound.
        enableInternet: false,
        labels: { app: "agent-runner" },
      });
    }
    try {
      await this.#container.interceptAllOutboundHttp(this.ctx.exports.Outbound);
      await this.#container.interceptOutboundHttps("*", this.ctx.exports.Outbound);
      await this.#container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
    } catch (error) {
      // The next request starts a new container.
      await this.#container.destroy();
      throw error;
    }
  }

  async #taskStatus(): Promise<TaskStatus> {
    const task = this.ctx.storage.kv.get<StoredTask>(KEY_TASK);
    const exitCode = await this.#readOptionalText(EXIT_CODE_PATH);
    if (exitCode !== undefined) return this.#outcome(Number.parseInt(exitCode, 10), task);

    const pid = await this.#readOptionalText(PID_PATH);
    if (pid === undefined) {
      // The task writes its PID right after it starts.
      return task === undefined ? { state: "none" } : { state: "running", ...task, ...EMPTY_PROGRESS };
    }

    const probe = await this.#run(["/bin/sh", "-c", TASK_RUNNING_SCRIPT, "probe", PID_PATH], "/", {});
    if (probe.exitCode === 0) return { state: "running", ...task, ...(await this.#progress()).progress };

    // The task can finish between the two reads.
    const lateExitCode = await this.#readOptionalText(EXIT_CODE_PATH);
    if (lateExitCode !== undefined) return this.#outcome(Number.parseInt(lateExitCode, 10), task);
    return { state: "lost", ...task, ...(await this.#progress()).progress };
  }

  // OpenCode exits non-zero on any model or session error, so the exit code decides.
  async #outcome(exitCode: number, task: StoredTask | undefined): Promise<TaskStatus> {
    const { progress, lastText, lastError } = await this.#progress();
    if (exitCode === 0) return { state: "succeeded", result: lastText, ...task, ...progress };
    if (lastError !== undefined) return { state: "failed", error: lastError, ...task, ...progress };
    const stderr = (await this.#readOptionalText(STDERR_PATH)) ?? "";
    return {
      state: "failed",
      error: `opencode exited with ${exitCode}: ${stderr.slice(-2000)}`,
      ...task,
      ...progress,
    };
  }

  async #progress(): Promise<{ progress: TaskProgress; lastText: string; lastError?: string }> {
    const recent: TaskEvent[] = [];
    let steps = 0;
    let cost = 0;
    let lastText = "";
    let lastError: string | undefined;
    const push = (event: TaskEvent) => {
      recent.push(event);
      if (recent.length > RECENT_EVENTS) recent.shift();
    };

    let body: ReadableStream<Uint8Array> | null = null;
    try {
      body = (await this.#files.readFile(EVENTS_PATH)).body;
    } catch (error) {
      if (!isMissingFile(error)) throw error;
    }

    for await (const line of readLines(body)) {
      const parsed = OpencodeEvent.safeParse(parseJson(line));
      if (!parsed.success) continue;
      const event = parsed.data;
      switch (event.type) {
        case "text":
          lastText = event.part.text;
          push({ kind: "text", text: clip(event.part.text) });
          break;
        case "tool_use":
          push({ kind: "tool", text: clip(`${event.part.tool}: ${event.part.state?.title ?? ""}`) });
          break;
        case "step_finish":
          steps += 1;
          cost += event.part.cost ?? 0;
          break;
        case "error":
          lastError = event.error.data?.message ?? event.error.name;
          push({ kind: "error", text: clip(lastError) });
          break;
      }
    }
    return { progress: { steps, cost, recent }, lastText, lastError };
  }

  async #readOptionalText(path: string): Promise<string | undefined> {
    try {
      return await (await this.#files.readFile(path)).text();
    } catch (error) {
      if (isMissingFile(error)) return undefined;
      throw error;
    }
  }

  async #run(command: string[], cwd: string, env: Record<string, string>): Promise<CommandResult> {
    const process = await this.#container.exec(command, { cwd, env });
    const output = await process.output();
    const decoder = new TextDecoder();
    return {
      exitCode: output.exitCode,
      stdout: decoder.decode(output.stdout),
      stderr: decoder.decode(output.stderr),
    };
  }

  #gitIdentity(): Record<string, string> {
    const name = this.env.GIT_AUTHOR_NAME || "agent-runner";
    const email = this.env.GIT_AUTHOR_EMAIL || "agent-runner@users.noreply.github.com";
    return {
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email,
    };
  }

  #instanceType(): InstanceType {
    const value = this.env.INSTANCE_TYPE ?? "standard-1";
    return (INSTANCE_TYPES as readonly string[]).includes(value)
      ? (value as InstanceType)
      : "standard-1";
  }
}

const EMPTY_PROGRESS: TaskProgress = { steps: 0, cost: 0, recent: [] };

// The real key is added by Outbound; OpenCode only needs a value to start.
const AGENT_ENV: Record<string, string> = {
  OPENCODE_API_KEY: "provided-by-worker",
  OPENCODE_CONFIG: "/etc/opencode/opencode.json",
  OPENCODE_DISABLE_MODELS_FETCH: "1",
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
  OPENCODE_DISABLE_LSP_DOWNLOAD: "1",
  OPENCODE_DISABLE_SHARE: "1",
  GIT_TERMINAL_PROMPT: "0",
};

function agentCommand(prompt: string, model: string): string[] {
  return [
    "opencode",
    "run",
    // One JSON event per line.
    "--format",
    "json",
    // Approve every tool call the config doesn't deny. The sandbox limits what they reach.
    "--auto",
    "--model",
    model,
    "--",
    prompt,
  ];
}

function failure(step: string[], result: CommandResult): PublishResult {
  const output = (result.stderr || result.stdout).trim().slice(-2000);
  return { ok: false, status: 502, error: `${step.slice(0, 2).join(" ")} failed: ${output}` };
}

function isMissingFile(error: unknown): boolean {
  return SandboxFileError.is(error) && error.code === "ENOENT";
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 300 ? `${flat.slice(0, 297)}...` : flat;
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

async function* readLines(body: ReadableStream<Uint8Array> | null): AsyncGenerator<string> {
  if (body === null) return;
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of body) {
    buffered += decoder.decode(chunk, { stream: true });
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    yield* lines;
  }
  buffered += decoder.decode();
  if (buffered !== "") yield buffered;
}
