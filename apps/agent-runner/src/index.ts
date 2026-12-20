import {
  DirectoryBackup,
  type DirectoryBackupGatewayBinding,
  type DirectoryBackupRecord,
} from "@cloudflare/sandbox";
import { DurableObject } from "cloudflare:workers";
import { verifyAccess } from "./access";
import { controlPage } from "./control-page";
import { startingPage } from "./starting-page";

// DirectoryBackup reaches R2 through this entrypoint. Never route HTTP to it.
export { DirectoryBackupGateway } from "@cloudflare/sandbox";

// The official OpenCode web UI (`opencode serve`) in a Cloudflare container that starts on the
// first request and stops when idle. Everything OpenCode keeps lives under /data, which is saved
// to R2 while in use and before shutdown, and restored on the next start.

// One personal instance.
const INSTANCE_NAME = "default";

const PORT = 4096;
const DATA_DIR = "/data";
const HOME_DIR = `${DATA_DIR}/home`;
const DB_PATH = `${HOME_DIR}/.local/share/opencode/opencode.db`;
// A consistent copy of the live database, made with SQLite's online backup before each upload.
const DB_COPY_DIR = `${DATA_DIR}/.db-backup`;
const DB_COPY = `${DB_COPY_DIR}/opencode.db`;
const READY_MARKER = "/tmp/opencode-ready";

// gitignore syntax, relative to DATA_DIR.
const BACKUP_EXCLUDES = [
  "/home/.local/share/opencode/opencode.db",
  "/home/.local/share/opencode/opencode.db-*",
  "/home/.cache/",
  "/home/.npm/",
  "/home/.local/share/pnpm/",
  "/home/.bun/install/cache/",
  "/.db-backup/*.tmp",
  "node_modules/",
];

// Worker secrets passed to OpenCode when they are set. Logging in with /connect inside
// OpenCode also works and persists, since it is stored under $HOME.
const PASSTHROUGH_ENV = [
  "OPENCODE_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "GITHUB_TOKEN",
] as const;

const INSTANCE_TYPES = [
  "lite",
  "basic",
  "standard-1",
  "standard-2",
  "standard-3",
  "standard-4",
] as const;
type InstanceType = (typeof INSTANCE_TYPES)[number];

const TICK_MS = 60_000;
const SERVER_START_TIMEOUT_MS = 90_000;
const ACTIVITY_PERSIST_INTERVAL_MS = 30_000;
const MAX_FAILED_SHUTDOWN_BACKUPS = 3;

const NOT_LISTENING_PREFIXES = [
  "The container is not listening in the TCP address ",
  "Container is not listening to port ",
];

interface OpencodeState extends DurableObjectState {
  readonly exports: Cloudflare.Exports & {
    readonly DirectoryBackupGateway: DirectoryBackupGatewayBinding;
  };
}

interface StoredBackup {
  record: DirectoryBackupRecord;
  at: number;
}

const KEY_LATEST = "backup:latest";
const KEY_PREVIOUS = "backup:previous";
const KEY_ACTIVITY = "activity:last";
const KEY_FAILED_SHUTDOWNS = "shutdown:failures";
const KEY_SERVER_PASSWORD = "server:password";

export class AgentSandbox extends DurableObject<Env> {
  readonly #container: Container;
  readonly #backups: DirectoryBackup;
  #starting: Promise<void> | undefined;
  #checkpointing: Promise<StoredBackup> | undefined;
  #ready = false;
  #lastActivity = 0;
  #activityPersistedAt = 0;

  constructor(ctx: OpencodeState, env: Env) {
    super(ctx, env);
    const container = ctx.container;
    if (container === undefined) throw new Error("Container binding is not configured");
    this.#container = container;
    this.#backups = new DirectoryBackup(container, ctx.exports.DirectoryBackupGateway, {
      binding: "BACKUPS",
      prefix: "opencode/",
    });
    // The inactivity timeout is not inherited by a new Durable Object instance.
    if (container.running) {
      void ctx.blockConcurrencyWhile(() =>
        container.setInactivityTimeout(this.#safetyTimeoutMs()),
      );
    }
  }

  override async fetch(request: Request): Promise<Response> {
    const serving = this.#container.running && this.#ready;
    if (!serving) {
      // A reconnecting event stream from a tab left open should not wake a stopped instance.
      if (!this.#container.running && isEventStream(request)) {
        return new Response("OpenCode is asleep", { status: 503, headers: { "Retry-After": "60" } });
      }
      // Opening the page on a cold instance: start in the background and show a loading page,
      // which reloads into OpenCode once it is serving.
      if (isNavigation(request)) {
        this.ctx.waitUntil(
          this.#ensureRunning().catch((cause: unknown) => {
            console.error({ event: "opencode.start.failed", error: describeError(cause) });
          }),
        );
        return new Response(startingPage(), {
          status: 503,
          headers: { "content-type": "text/html; charset=utf-8", "Retry-After": "5" },
        });
      }
    }
    try {
      await this.#ensureRunning();
    } catch (cause) {
      console.error({ event: "opencode.start.failed", error: describeError(cause) });
      return new Response("OpenCode failed to start", { status: 502 });
    }
    this.#touch();
    try {
      return await this.#forward(request);
    } catch (cause) {
      if (isNotListening(cause)) {
        this.#ready = false;
        return new Response("OpenCode is not listening", { status: 503 });
      }
      console.error({ event: "opencode.forward.failed", error: describeError(cause) });
      return new Response("OpenCode request failed", { status: 502 });
    }
  }

  async status() {
    return {
      running: this.#container.running,
      ready: this.#container.running && this.#ready,
      starting: this.#starting !== undefined,
      lastActivity: isoOrNull(this.#lastActivityAt()),
      latestBackup: summarize(this.ctx.storage.kv.get<StoredBackup>(KEY_LATEST)),
      previousBackup: summarize(this.ctx.storage.kv.get<StoredBackup>(KEY_PREVIOUS)),
      nextCheck: isoOrNull(await this.ctx.storage.getAlarm()),
    };
  }

  async backupNow() {
    if (!this.#container.running) return { saved: false, reason: "not running" };
    const stored = await this.#checkpoint();
    return { saved: true, backup: summarize(stored) };
  }

  async stop() {
    if (!this.#container.running) return { stopped: false, reason: "not running" };
    await this.#shutdown("manual", { force: false });
    return { stopped: !this.#container.running };
  }

  override async alarm(): Promise<void> {
    if (!this.#container.running) {
      this.#ready = false;
      return;
    }
    const now = Date.now();
    try {
      if ((await this.#activeSessions()) > 0) this.#touch(true);
      const idleFor = now - this.#lastActivityAt();
      if (idleFor >= this.#idleMs()) {
        const stopped = await this.#shutdown("idle", { force: false });
        if (stopped) return;
      } else {
        const latest = this.ctx.storage.kv.get<StoredBackup>(KEY_LATEST);
        const lastBackupAt = latest?.at ?? 0;
        if (now - lastBackupAt >= this.#checkpointMs() && this.#lastActivityAt() > lastBackupAt) {
          await this.#checkpoint();
        }
      }
    } catch (cause) {
      console.error({ event: "opencode.alarm.failed", error: describeError(cause) });
    }
    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
  }

  // Starts the container and restores state, or confirms an already running one is serving.
  #ensureRunning(): Promise<void> {
    if (this.#container.running && this.#ready) return Promise.resolve();
    if (this.#starting !== undefined) return this.#starting;
    const starting = this.#start().finally(() => {
      if (this.#starting === starting) this.#starting = undefined;
    });
    this.#starting = starting;
    return starting;
  }

  async #start(): Promise<void> {
    if (this.#container.running) {
      // Started by an earlier Durable Object instance. Finish its setup if it never did.
      const marker = await this.#container.exec(["test", "-e", READY_MARKER]);
      if ((await marker.exitCode) !== 0) await this.#restoreAndRelease();
    } else {
      const image = this.#container.images.opencode;
      if (image === undefined) throw new Error("Container image 'opencode' is not configured");
      this.#container.start({
        image,
        instance: this.#instanceType(),
        enableInternet: true,
        env: this.#containerEnv(),
        labels: { app: "opencode" },
      });
      await this.#container.setInactivityTimeout(this.#safetyTimeoutMs());
      this.ctx.storage.kv.put(KEY_FAILED_SHUTDOWNS, 0);
      try {
        await this.#restoreAndRelease();
      } catch (cause) {
        await this.#container.destroy(cause).catch(() => {});
        throw cause;
      }
    }
    await this.#waitForServer();
    this.#ready = true;
    this.#touch(true);
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    }
  }

  // Restores /data from the latest backup, puts the database copy in place, and lets
  // start.sh launch `opencode serve`.
  async #restoreAndRelease(): Promise<void> {
    const latest = this.ctx.storage.kv.get<StoredBackup>(KEY_LATEST);
    if (latest !== undefined) {
      await this.#backups.restore(latest.record, { dir: DATA_DIR });
      console.log({ event: "opencode.restored", id: latest.record.id, size: latest.record.size });
    }
    await this.#sh(
      [
        "set -e",
        `mkdir -p "${HOME_DIR}/.local/share/opencode"`,
        `if [ -f "${DB_COPY}" ] && [ ! -f "${DB_PATH}" ]; then cp "${DB_COPY}" "${DB_PATH}"; fi`,
        `touch "${READY_MARKER}"`,
      ].join("\n"),
    );
  }

  async #waitForServer(): Promise<void> {
    const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (!this.#container.running) throw new Error("OpenCode exited during startup");
      try {
        const response = await this.#container
          .getTcpPort(PORT)
          .fetch("http://localhost/api/info", { headers: this.#authHeaders() });
        await response.body?.cancel();
        return;
      } catch (cause) {
        if (!isNotListening(cause)) throw cause;
      }
      await scheduler.wait(250);
    }
    throw new Error(`OpenCode did not listen on port ${PORT} within ${SERVER_START_TIMEOUT_MS} ms`);
  }

  // The browser is authenticated by Cloudflare Access; OpenCode's own password stays in the
  // Worker and is added here. Access credentials are not passed on to the container.
  async #forward(request: Request): Promise<Response> {
    const url = new URL(request.url);
    url.protocol = "http:";
    const headers = new Headers(request.headers);
    headers.set("Authorization", this.#authHeaders().Authorization);
    headers.delete("Cf-Access-Jwt-Assertion");
    headers.delete("Cf-Access-Authenticated-User-Email");
    const cookie = withoutAccessCookies(headers.get("Cookie"));
    if (cookie) headers.set("Cookie", cookie);
    else headers.delete("Cookie");

    const upstream = await this.#container
      .getTcpPort(PORT)
      .fetch(new Request(url, new Request(request, { headers })));
    if (upstream.webSocket) return this.#bridgeWebSocket(upstream);
    return upstream;
  }

  // Accepting both ends in the Durable Object keeps the instance alive while the socket is
  // open, and lets terminal input count as activity. A plain pass-through does neither.
  #bridgeWebSocket(upstream: Response): Response {
    const remote = upstream.webSocket!;
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    remote.accept();
    server.accept();

    server.addEventListener("message", (event) => {
      this.#touch();
      safely(() => remote.send(event.data));
    });
    remote.addEventListener("message", (event) => safely(() => server.send(event.data)));
    server.addEventListener("close", (event) => safely(() => remote.close(event.code, event.reason)));
    remote.addEventListener("close", (event) => safely(() => server.close(event.code, event.reason)));
    server.addEventListener("error", () => safely(() => remote.close(1011, "client error")));
    remote.addEventListener("error", () => safely(() => server.close(1011, "upstream error")));

    const headers = new Headers();
    const protocol = upstream.headers.get("Sec-WebSocket-Protocol");
    if (protocol) headers.set("Sec-WebSocket-Protocol", protocol);
    return new Response(null, { status: 101, webSocket: client, headers });
  }

  // Saves a consistent copy of the database plus the rest of /data to R2, keeping the
  // latest and previous backups.
  #checkpoint(): Promise<StoredBackup> {
    if (this.#checkpointing !== undefined) return this.#checkpointing;
    const run = (async () => {
      await this.#sh(
        [
          "set -e",
          `mkdir -p "${DB_COPY_DIR}"`,
          `if [ -f "${DB_PATH}" ]; then`,
          `  sqlite3 -cmd ".timeout 15000" "${DB_PATH}" ".backup '${DB_COPY}.tmp'"`,
          `  mv "${DB_COPY}.tmp" "${DB_COPY}"`,
          "fi",
        ].join("\n"),
      );
      const record = await this.#backups.backup({
        dir: DATA_DIR,
        name: `opencode-${new Date().toISOString()}`,
        exclude: BACKUP_EXCLUDES,
      });
      const stored: StoredBackup = { record, at: Date.now() };
      const kv = this.ctx.storage.kv;
      const latest = kv.get<StoredBackup>(KEY_LATEST);
      const previous = kv.get<StoredBackup>(KEY_PREVIOUS);
      kv.put(KEY_LATEST, stored);
      if (latest !== undefined) kv.put(KEY_PREVIOUS, latest);
      if (previous !== undefined) {
        await this.#backups.delete(previous.record).catch((cause: unknown) => {
          console.error({ event: "opencode.backup.delete.failed", error: describeError(cause) });
        });
      }
      console.log({ event: "opencode.backup.saved", id: record.id, size: record.size });
      return stored;
    })().finally(() => {
      if (this.#checkpointing === run) this.#checkpointing = undefined;
    });
    this.#checkpointing = run;
    return run;
  }

  // Returns true when the container was stopped.
  async #shutdown(reason: string, { force }: { force: boolean }): Promise<boolean> {
    const kv = this.ctx.storage.kv;
    const latest = kv.get<StoredBackup>(KEY_LATEST);
    const needsBackup = latest === undefined || this.#lastActivityAt() > latest.at;
    if (needsBackup) {
      try {
        await this.#checkpoint();
        kv.put(KEY_FAILED_SHUTDOWNS, 0);
      } catch (cause) {
        const failures = (kv.get<number>(KEY_FAILED_SHUTDOWNS) ?? 0) + 1;
        kv.put(KEY_FAILED_SHUTDOWNS, failures);
        console.error({ event: "opencode.shutdown.backup.failed", failures, error: describeError(cause) });
        // Keep running and retry, but don't run forever on a broken backup.
        if (!force && failures < MAX_FAILED_SHUTDOWN_BACKUPS) return false;
      }
    }
    await this.#container.destroy();
    await this.ctx.storage.deleteAlarm();
    this.#ready = false;
    console.log({ event: "opencode.stopped", reason });
    return true;
  }

  async #activeSessions(): Promise<number> {
    try {
      const response = await this.#container
        .getTcpPort(PORT)
        .fetch("http://localhost/api/session/active", { headers: this.#authHeaders() });
      if (!response.ok) {
        await response.body?.cancel();
        return 0;
      }
      return countEntries(await response.json());
    } catch (cause) {
      if (!isNotListening(cause)) {
        console.error({ event: "opencode.sessions.failed", error: describeError(cause) });
      }
      return 0;
    }
  }

  async #sh(script: string): Promise<void> {
    const process = await this.#container.exec(["sh", "-c", script]);
    const { exitCode, stderr } = await process.output();
    if (exitCode !== 0) {
      throw new Error(`Command failed (${exitCode}): ${new TextDecoder().decode(stderr)}`);
    }
  }

  #touch(persist = false): void {
    const now = Date.now();
    this.#lastActivity = now;
    if (persist || now - this.#activityPersistedAt >= ACTIVITY_PERSIST_INTERVAL_MS) {
      this.#activityPersistedAt = now;
      this.ctx.storage.kv.put(KEY_ACTIVITY, now);
    }
  }

  #lastActivityAt(): number {
    return Math.max(this.#lastActivity, this.ctx.storage.kv.get<number>(KEY_ACTIVITY) ?? 0);
  }

  // OpenCode's server password. Only this Durable Object and the container know it: the
  // container is reachable only through here, and the browser signs in with Access instead.
  #serverPassword(): string {
    const kv = this.ctx.storage.kv;
    let password = kv.get<string>(KEY_SERVER_PASSWORD);
    if (password === undefined) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      password = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      kv.put(KEY_SERVER_PASSWORD, password);
    }
    return password;
  }

  #containerEnv(): Record<string, string> {
    const env: Record<string, string> = {
      HOME: HOME_DIR,
      OPENCODE_DB: DB_PATH,
      OPENCODE_PASSWORD: this.#serverPassword(),
      GIT_TERMINAL_PROMPT: "0",
    };
    const secrets = this.env as unknown as Record<string, unknown>;
    for (const name of PASSTHROUGH_ENV) {
      const value = secrets[name];
      if (typeof value === "string" && value !== "") env[name] = value;
    }
    // The GitHub CLI reads GH_TOKEN.
    if (env.GITHUB_TOKEN) env.GH_TOKEN = env.GITHUB_TOKEN;
    return env;
  }

  #authHeaders(): { Authorization: string } {
    return { Authorization: `Basic ${btoa(`opencode:${this.#serverPassword()}`)}` };
  }

  #instanceType(): InstanceType {
    const value = this.env.INSTANCE_TYPE ?? "standard-1";
    return (INSTANCE_TYPES as readonly string[]).includes(value)
      ? (value as InstanceType)
      : "standard-1";
  }

  #idleMs(): number {
    return minutes(this.env.IDLE_MINUTES, 20);
  }

  #checkpointMs(): number {
    return minutes(this.env.CHECKPOINT_MINUTES, 5);
  }

  // Backstop for when alarms stop running: Cloudflare stops the container this long after
  // the Durable Object goes quiet. Normal shutdowns happen earlier, from the alarm.
  #safetyTimeoutMs(): number {
    return Math.min(this.#idleMs() + 15 * 60_000, 6 * 60 * 60_000);
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    // Checked before anything can wake the container.
    const access = await verifyAccess(request, env);
    if (!access.ok) return new Response(`${access.reason}\n`, { status: access.status });

    const instance = env.SANDBOX.getByName(INSTANCE_NAME);
    const url = new URL(request.url);
    if (url.pathname === "/_cloud" || url.pathname.startsWith("/_cloud/")) {
      const route = `${request.method} ${url.pathname.replace(/\/$/, "")}`;
      // Only this site's own pages may trigger actions, not a link or form on another site.
      if (request.method === "POST" && request.headers.get("Origin") !== url.origin) {
        return Response.json({ error: "Cross-origin request refused" }, { status: 403 });
      }
      if (route === "GET /_cloud") {
        return new Response(controlPage(), { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      if (route === "GET /_cloud/status") return Response.json(await instance.status());
      if (route === "POST /_cloud/backup") return Response.json(await instance.backupNow());
      if (route === "POST /_cloud/stop") return Response.json(await instance.stop());
      return new Response("Not found", { status: 404 });
    }
    return instance.fetch(request);
  },
} satisfies ExportedHandler<Env>;

// Access sets CF_Authorization (and CF_AppSession); OpenCode has no use for them.
function withoutAccessCookies(cookie: string | null): string {
  if (!cookie) return "";
  return cookie
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "" && !/^CF_(Authorization|AppSession)=/i.test(part))
    .join("; ");
}

function isNavigation(request: Request): boolean {
  return (
    request.method === "GET" &&
    (request.headers.get("Sec-Fetch-Mode") === "navigate" ||
      (request.headers.get("Accept")?.includes("text/html") ?? false))
  );
}

function isEventStream(request: Request): boolean {
  return request.headers.get("Accept")?.includes("text/event-stream") ?? false;
}

function isNotListening(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    NOT_LISTENING_PREFIXES.some((prefix) => cause.message.startsWith(prefix))
  );
}

// The shape of /api/session/active ({"data": {...}} in 2.6) isn't pinned down in the docs:
// count entries wherever they are.
function countEntries(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (value !== null && typeof value === "object") {
    if ("data" in value) return countEntries((value as { data: unknown }).data);
    const values = Object.values(value);
    const lists = values.filter(Array.isArray);
    if (lists.length > 0) return lists.reduce((total, list) => total + list.length, 0);
    return values.length;
  }
  return 0;
}

function minutes(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return (Number.isFinite(parsed) && parsed > 0 ? parsed : fallback) * 60_000;
}

function summarize(stored: StoredBackup | undefined) {
  if (stored === undefined) return null;
  return { id: stored.record.id, size: stored.record.size, at: new Date(stored.at).toISOString() };
}

function isoOrNull(time: number | null): string | null {
  return time ? new Date(time).toISOString() : null;
}

function safely(action: () => void): void {
  try {
    action();
  } catch {
    // The other side is already closed.
  }
}

// Structured logs drop an Error's message and stack because they are not enumerable.
function describeError(cause: unknown): string {
  return cause instanceof Error && cause.stack !== undefined ? cause.stack : String(cause);
}
