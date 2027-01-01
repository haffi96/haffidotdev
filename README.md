# haffi.dev apps

Monorepo for AI-built apps deployed to Cloudflare Workers under `haffi.dev`.

## Structure

```txt
apps/
  mywebsite/     Personal website at haffi.dev
  agent-runner/  OpenCode web UI in an on-demand Cloudflare container at agents.haffi.dev
  tutor/         Language tutor at lingua.haffi.dev
  games/         Browser sports games at games.haffi.dev
  job-agent/     Job application agent at jobs.haffi.dev
  next/          Next.js starter at next.haffi.dev
  tanstack/      TanStack Start starter at tanstack.haffi.dev
libraries/
  engine/        WebGPU engine and Blender animation sources
  shared/        Shared TypeScript package
```

## Requirements

- Node.js 22+
- pnpm 9+
- Cloudflare account with `haffi.dev` in the account

Install pnpm if needed:

```sh
npm install --global pnpm@9.15.4
```

Install dependencies:

```sh
pnpm install
```

## Local Development

Run all apps:

```sh
pnpm dev
```

Run one app:

```sh
pnpm --filter @haffi/mywebsite dev
pnpm --filter @haffi/games dev
pnpm --filter @haffi/job-agent dev
pnpm --filter @haffi/next dev
pnpm --filter @haffi/tanstack dev
```

## Cloudflare Setup

Wrangler is installed as a workspace dependency. After `pnpm install`, authenticate locally:

```sh
pnpm wrangler login
pnpm wrangler whoami
```

The app configs define custom domains:

- `apps/games/wrangler.jsonc` -> `games.haffi.dev`
- `apps/mywebsite/wrangler.jsonc` -> `haffi.dev`
- `apps/job-agent/wrangler.jsonc` -> `jobs.haffi.dev`
- `apps/next/wrangler.jsonc` -> `next.haffi.dev`
- `apps/tanstack/wrangler.jsonc` -> `tanstack.haffi.dev`

Deploy locally:

```sh
pnpm deploy:mywebsite
pnpm deploy:games
pnpm deploy:job-agent
pnpm deploy:agent-runner
pnpm deploy:tutor
pnpm deploy:next
pnpm deploy:tanstack
```

`apps/tutor` uses Workers AI and Cloudflare Containers. See [tutor setup](apps/tutor/README.md).

`apps/job-agent` also requires D1, R2, and app secrets. See `apps/job-agent/README.md` for setup.

`apps/agent-runner` deploys from GitHub Actions and needs Cloudflare Access set up. See `apps/agent-runner/README.md`.

## GitHub Deploys

Pushes to `main` run `.github/workflows/deploy.yml` (next, tanstack, mywebsite), `.github/workflows/deploy-agent-runner.yml` and `.github/workflows/deploy-tutor.yml` (agent-runner and tutor, when their files change).

The [Games workflows](apps/games/README.md#deployments) build the game and engine on relevant changes. Pull requests get a preview and pushes to `main` deploy to `games.haffi.dev`.

Pull requests that touch `apps/mywebsite` or `apps/tutor` also get preview deploys on `*.preview.haffi.dev`. `.github/workflows/cloudflare-cleanup.yml` deletes a PR's previews (Workers, containers and images) when it closes, and sweeps daily for any whose PR is no longer open. To list or remove stale previews by hand:

```sh
node .github/scripts/prune-previews.mjs --dry-run   # list previews of PRs that are not open
node .github/scripts/prune-previews.mjs             # delete them
node .github/scripts/prune-previews.mjs --pr 13     # delete one PR's previews
```

The same daily run prunes old production container images. A Worker version pins its image by
digest, so every image the live deployment or any `wrangler rollback` target uses is kept, as are
the newest 3 builds, builds under 7 days old and hand-made tags. Wrangler's `wrangler-<id>` tags
are build timestamps in base-36 milliseconds, and `--dry-run` prints them as dates:

```sh
node .github/scripts/prune-images.mjs --dry-run     # show each tag, its build time and why it is kept
```

Add these GitHub repository secrets:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`

The API token needs Workers deploy permissions and permission to manage routes/custom domains for `haffi.dev`.
