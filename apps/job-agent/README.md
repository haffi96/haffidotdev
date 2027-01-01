# Job Agent

TanStack Start app for `jobs.haffi.dev`, deployed to Cloudflare Workers with D1 for structured data and R2 for document storage.

## Cloudflare Resources

Create the backing resources from the repository root:

```sh
pnpm wrangler d1 create haffi-job-agent
pnpm wrangler r2 bucket create haffi-job-agent-documents
```

Copy the generated D1 `database_id` into `wrangler.jsonc`.

Apply migrations:

```sh
pnpm --dir apps/job-agent wrangler d1 migrations apply haffi-job-agent --local
pnpm --dir apps/job-agent wrangler d1 migrations apply haffi-job-agent --remote
```

## Secrets

Set these in the Cloudflare UI or with `wrangler secret put`:

```txt
BETTER_AUTH_SECRET
BETTER_AUTH_URL
GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET
OPENAI_API_KEY
ALLOWED_EMAILS
```

For local development, create `.dev.vars` in this directory with the same keys. Do not commit it.

## Access and usage limits

Only approved accounts can use the app's API. An account is approved when its email is in `ALLOWED_EMAILS`
(comma-separated) and is verified. If the list is empty, nobody is approved. Every route that calls `requireUser`
is covered.

Google sign-in verifies the email. Password sign-up is off, and existing password accounts are unverified, so
Google refuses to link to them. After confirming that an existing password account is yours, verify it once:

```sh
pnpm --dir apps/job-agent wrangler d1 execute haffi-job-agent --remote --command "UPDATE user SET emailVerified = 1 WHERE email = 'you@example.com'"
```

Each approved user gets `DAILY_AI_LIMIT` OpenAI-backed requests per UTC day (set in `wrangler.jsonc`, 20 by default),
shared by generate, revise and CV parsing. Failed attempts count too.

Before deploying this for the first time, apply the D1 migrations and set the `ALLOWED_EMAILS` secret.

## Commands

```sh
pnpm --filter @haffi/job-agent dev
pnpm --filter @haffi/job-agent check
pnpm --filter @haffi/job-agent test
pnpm --filter @haffi/job-agent build
pnpm deploy:job-agent
```
