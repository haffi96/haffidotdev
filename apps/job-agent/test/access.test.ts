import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppEnv } from "#/lib/env";

// The handlers, Better Auth and D1/R2 (through Miniflare) are real. Only the OpenAI calls are mocked.
const ctx = vi.hoisted(() => ({ env: {} as AppEnv, dispose: async () => {} }));
const ai = vi.hoisted(() => ({
  fetchJobDescription: vi.fn(),
  generateApplicationDocuments: vi.fn(),
  reviseApplicationDocuments: vi.fn(),
  parseCvIntoExperience: vi.fn(),
  tailoringModelName: () => "test-model"
}));

vi.mock("#/lib/ai", () => ai);
vi.mock("cloudflare:workers", async () => {
  const { getPlatformProxy } = await import("wrangler");
  const proxy = await getPlatformProxy({ persist: false, envFiles: [] });
  Object.assign(ctx.env, {
    DB: proxy.env.DB,
    DOCUMENTS: proxy.env.DOCUMENTS,
    BETTER_AUTH_SECRET: secret,
    BETTER_AUTH_URL: origin,
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test"
  });
  ctx.dispose = proxy.dispose;
  return { env: ctx.env };
});

const secret = vi.hoisted(() => "test-secret-that-is-at-least-32-characters");
const origin = vi.hoisted(() => "http://localhost:3000");

type Handler = (input: { request: Request; params: { _splat: string } }) => Promise<Response>;
type RouteModule = { Route: { options: unknown } };

const routeLoaders = {
  "/api/generate": () => import("#/routes/api/generate"),
  "/api/revise": () => import("#/routes/api/revise"),
  "/api/parse-cv": () => import("#/routes/api/parse-cv"),
  "/api/upload": () => import("#/routes/api/upload"),
  "/api/comments": () => import("#/routes/api/comments"),
  "/api/app-data": () => import("#/routes/api/app-data"),
  "/api/document/$": () => import("#/routes/api/document/$"),
  "/api/auth/$": () => import("#/routes/api/auth/$")
};
type Path = keyof typeof routeLoaders;

const aiPaths = ["/api/generate", "/api/revise", "/api/parse-cv"] as const;
const bodies = {
  "/api/generate": { companyName: "Acme", jobDescription: "Build things" },
  "/api/revise": { generationId: "gen" },
  "/api/parse-cv": { documentId: "doc" }
};

async function call(path: Path, options: { cookie?: string; body?: unknown; method?: "GET" | "POST"; url?: string } = {}) {
  const method = options.method || "POST";
  const module = (await routeLoaders[path]()) as RouteModule;
  const handlers = (module.Route.options as { server: { handlers: Record<string, Handler> } }).server.handlers;
  const request = new Request(`${origin}${options.url || path}`, {
    method,
    headers: { "content-type": "application/json", origin, ...(options.cookie ? { cookie: options.cookie } : {}) },
    body: method === "POST" ? JSON.stringify(options.body ?? {}) : undefined
  });
  return handlers[method]!({ request, params: { _splat: "doc" } });
}

function modelCalls() {
  return ai.generateApplicationDocuments.mock.calls.length + ai.reviseApplicationDocuments.mock.calls.length + ai.parseCvIntoExperience.mock.calls.length;
}

async function signIn(email: string, emailVerified: boolean) {
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  await ctx.env.DB.batch([
    ctx.env.DB.prepare("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, 'Test', ?, ?, ?, ?)").bind(id, email, emailVerified ? 1 : 0, now, now),
    ctx.env.DB.prepare("INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?, ?, ?, ?, ?, ?)").bind(id, now + 3600, `token-${id}`, now, now, id)
  ]);
  const signature = createHmac("sha256", secret).update(`token-${id}`).digest("base64");
  return { id, cookie: `better-auth.session_token=${encodeURIComponent(`token-${id}.${signature}`)}` };
}

/** Gives the user everything revise and parse-cv need to reach the model. */
async function seedWork(userId: string) {
  await ctx.env.DOCUMENTS.put("cv", "My CV");
  await ctx.env.DB.batch([
    ctx.env.DB.prepare("INSERT INTO document (id, user_id, kind, filename, content_type, r2_key) VALUES ('doc', ?, 'source_cv', 'cv.txt', 'text/plain', 'cv')").bind(userId),
    ctx.env.DB.prepare("INSERT INTO job_application_session (id, user_id) VALUES ('session', ?)").bind(userId),
    ctx.env.DB.prepare("INSERT INTO job_generation (id, user_id, session_id, generated_cv, generated_cover_letter, model) VALUES ('gen', ?, 'session', 'cv', 'letter', 'm')").bind(userId),
    ctx.env.DB.prepare("INSERT INTO generation_comment (id, user_id, generation_id, document_kind, comment_text) VALUES ('comment', ?, 'gen', 'cv', 'Shorter')").bind(userId)
  ]);
}

beforeAll(async () => {
  await import("cloudflare:workers");
  for (const file of readdirSync("migrations").sort()) {
    const statements = readFileSync(`migrations/${file}`, "utf8").split(";").map((sql) => sql.trim()).filter(Boolean);
    await ctx.env.DB.batch(statements.map((sql) => ctx.env.DB.prepare(sql)));
  }
});

afterAll(() => ctx.dispose());

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  ai.generateApplicationDocuments.mockResolvedValue({ tailoredCv: "cv", coverLetter: "letter" });
  ai.reviseApplicationDocuments.mockResolvedValue({ tailoredCv: "cv", coverLetter: "letter" });
  ai.parseCvIntoExperience.mockResolvedValue([]);
  ctx.env.ALLOWED_EMAILS = "first@example.com, Owner@Example.com";
  ctx.env.DAILY_AI_LIMIT = "20";
  await ctx.env.DB.exec("DELETE FROM user");
});

describe("access", () => {
  const rejected = [
    { name: "an account that is not listed", email: "stranger@example.com", verified: true },
    { name: "a listed email that is not verified", email: "owner@example.com", verified: false }
  ];

  for (const path of aiPaths) {
    it(`${path} rejects a signed-out request`, async () => {
      expect((await call(path, { body: bodies[path] })).status).toBe(401);
      expect(modelCalls()).toBe(0);
    });

    for (const account of rejected) {
      it(`${path} rejects ${account.name}`, async () => {
        const user = await signIn(account.email, account.verified);
        await seedWork(user.id);
        expect((await call(path, { cookie: user.cookie, body: bodies[path] })).status).toBe(403);
        expect(modelCalls()).toBe(0);
      });
    }

    it(`${path} lets an approved account reach the model`, async () => {
      const user = await signIn("owner@example.com", true);
      await seedWork(user.id);
      expect((await call(path, { cookie: user.cookie, body: bodies[path] })).status).toBe(200);
      expect(modelCalls()).toBe(1);
    });
  }

  it("rejects an unapproved account on the other data routes", async () => {
    const { cookie } = await signIn("stranger@example.com", true);
    expect((await call("/api/upload", { cookie })).status).toBe(403);
    expect((await call("/api/comments", { cookie })).status).toBe(403);
    expect((await call("/api/app-data", { cookie })).status).toBe(403);
    expect((await call("/api/app-data", { cookie, method: "GET" })).status).toBe(403);
    expect((await call("/api/document/$", { cookie, method: "GET" })).status).toBe(403);
  });

  it.each([undefined, "", " , "])("approves nobody when the list is %j", async (list) => {
    ctx.env.ALLOWED_EMAILS = list;
    const { cookie } = await signIn("owner@example.com", true);
    expect((await call("/api/generate", { cookie, body: bodies["/api/generate"] })).status).toBe(403);
  });

  it("refuses password sign-up", async () => {
    const response = await call("/api/auth/$", {
      url: "/api/auth/sign-up/email",
      body: { name: "New", email: "owner@example.com", password: "a-long-password" }
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" });
    expect(await ctx.env.DB.prepare("SELECT id FROM user").first()).toBeNull();
  });
});

describe("daily cap", () => {
  it("is shared by generate, revise and CV parsing", async () => {
    ctx.env.DAILY_AI_LIMIT = "3";
    const user = await signIn("owner@example.com", true);
    await seedWork(user.id);
    for (const path of aiPaths) expect((await call(path, { cookie: user.cookie, body: bodies[path] })).status).toBe(200);

    // Revise resolves its comments, so open another one for it to get as far as the cap.
    await ctx.env.DB.exec("UPDATE generation_comment SET status = 'open'");
    for (const path of aiPaths) expect((await call(path, { cookie: user.cookie, body: bodies[path] })).status).toBe(429);
    expect(modelCalls()).toBe(3);
  });

  it("holds under parallel requests", async () => {
    ctx.env.DAILY_AI_LIMIT = "2";
    const { cookie } = await signIn("owner@example.com", true);
    const responses = await Promise.all(Array.from({ length: 6 }, () => call("/api/generate", { cookie, body: bodies["/api/generate"] })));
    expect(responses.map((response) => response.status).sort()).toEqual([200, 200, 429, 429, 429, 429]);
    expect(modelCalls()).toBe(2);
  });

  it("is counted per user and per day", async () => {
    ctx.env.DAILY_AI_LIMIT = "1";
    const first = await signIn("first@example.com", true);
    const owner = await signIn("owner@example.com", true);
    const generate = async (cookie: string) => (await call("/api/generate", { cookie, body: bodies["/api/generate"] })).status;

    expect(await generate(first.cookie)).toBe(200);
    expect(await generate(first.cookie)).toBe(429);
    expect(await generate(owner.cookie)).toBe(200);

    await ctx.env.DB.exec("UPDATE ai_usage SET day = '2000-01-01'");
    expect(await generate(first.cookie)).toBe(200);
  });

  it("blocks every request when set to 0", async () => {
    ctx.env.DAILY_AI_LIMIT = "0";
    const { cookie } = await signIn("owner@example.com", true);
    expect((await call("/api/generate", { cookie, body: bodies["/api/generate"] })).status).toBe(429);
  });

  it.each([undefined, "", "lots"])("falls back to 20 when set to %j", async (value) => {
    const { dailyAiLimit } = await import("#/lib/usage");
    ctx.env.DAILY_AI_LIMIT = value;
    expect(dailyAiLimit()).toBe(20);
  });

  it("does not charge for requests that never reach the model", async () => {
    const { cookie } = await signIn("owner@example.com", true);
    expect((await call("/api/generate", { cookie, body: {} })).status).toBe(400);
    expect(await ctx.env.DB.prepare("SELECT * FROM ai_usage").first()).toBeNull();
  });
});
