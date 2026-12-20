# Agent Runner

Remote coding agents at `https://agents.haffi.dev`: OpenCode runs in a Cloudflare container
on a free OpenCode model (DeepSeek V4.1 Flash Free by default), edits a GitHub repo, and hands
back a diff or a pull request.

Based on Cloudflare's [coding agent runner](https://developers.cloudflare.com/sandbox/get-started/build-a-coding-agent-runner/)
and [OpenCode in a sandbox](https://developers.cloudflare.com/sandbox/coding-agents/opencode/).

```txt
Browser / curl ──Bearer RUNNER_TOKEN──▶ Worker (src/index.ts)
                                          └─▶ AgentSandbox Durable Object, one per sandbox name (src/sandbox.ts)
                                                └─▶ Container: opencode run --format json --auto
                                                      └─ every HTTP(S) request ─▶ Outbound (src/outbound.ts)
                                                           opencode.ai/inference/*     + OPENCODE_API_KEY, or "public"
                                                           github.com                  + GITHUB_TOKEN (if set)
                                                           EXTRA_ALLOWED_HOSTS         passed through
                                                           anything else               403
```

- The container has no direct Internet access and never sees a real secret: it gets the
  placeholder key `provided-by-worker`, and Outbound swaps in the real one (or OpenCode's
  keyless `public` access when `OPENCODE_API_KEY` isn't set).
- Each sandbox name is its own container. A task runs in the background; an alarm checks it
  every minute, which keeps the container alive until OpenCode exits.
- The container disk is wiped when it stops (30 minutes after the last request, or with
  **Stop sandbox**). Push a branch or open a PR to keep the work.

## Setup

Requires the Workers Paid plan (Containers). Deploys run from GitHub Actions
(`.github/workflows/deploy-agent-runner.yml`) on every push to `main` that touches this app,
or by hand from the Actions tab. Worker secrets come from GitHub repository secrets:

| GitHub secret | Worker secret | |
| --- | --- | --- |
| `AGENT_RUNNER_TOKEN` | `RUNNER_TOKEN` | Required. The password for the page and API. You make it up. |
| `AGENT_RUNNER_OPENCODE_API_KEY` | `OPENCODE_API_KEY` | Optional. A free [OpenCode console](https://opencode.ai) key raises the anonymous free limit; a Go subscription on it unlocks `opencode-go/*`. |
| `AGENT_RUNNER_GITHUB_TOKEN` | `GITHUB_TOKEN` | Optional. Fine-grained token for private repos and PRs, limited to the repos the agent may touch, with **Contents** and **Pull requests** read and write. |

Generate the runner token, keep a copy (password manager), and store it:

```sh
openssl rand -hex 32                              # copy the output
gh secret set AGENT_RUNNER_TOKEN                  # paste it when asked
gh secret set AGENT_RUNNER_OPENCODE_API_KEY       # optional
gh secret set AGENT_RUNNER_GITHUB_TOKEN           # optional
gh workflow run deploy-agent-runner.yml           # or push to main
```

Secrets are added on each deploy and never deleted by it: to remove one, run
`pnpm wrangler secret delete <NAME>` here. The Cloudflare API token in `CLOUDFLARE_API_TOKEN`
also needs permission to deploy Containers. The first deploy builds and pushes the image, which
takes a few minutes, and the container can take a few more to be ready.

To deploy from this machine instead (needs Docker and `pnpm wrangler login`):
`pnpm wrangler secret put RUNNER_TOKEN` (and the optional two), then `pnpm run deploy`.

## Use

Open `https://agents.haffi.dev`, paste the runner token, a GitHub repo URL and a prompt, pick a
model, and run. A cold sandbox boots and clones first (about a minute); while it stays up (30 minutes after
the last request), later tasks on the same repo start straight away. The status panel follows
the agent's tool calls. Then read the diff or open a pull request.

The same API with curl:

```sh
URL=https://agents.haffi.dev/api/sandboxes/agent-1
AUTH="Authorization: Bearer $RUNNER_TOKEN"

curl -H "$AUTH" "$URL/task" --json '{"repository": {"url": "https://github.com/octocat/Hello-World"},
  "prompt": "Add NOTES.md summarising this repo. Do not commit."}'   # clones if needed
curl -H "$AUTH" "$URL/repository" --json '{"url": "https://github.com/octocat/Hello-World"}'  # re-clone
curl -H "$AUTH" "$URL"                          # repository + task state, steps, cost, recent events
curl -H "$AUTH" "$URL/diff"                     # or: curl ... | git apply, in your checkout
curl -H "$AUTH" "$URL/pull-request" --json '{"title": "Add NOTES.md"}'
curl -H "$AUTH" -X POST "$URL/stop"
```

The model picker lists `src/models.ts`: every tool-calling model the pinned OpenCode in the
image knows, plus `container/opencode.json`, grouped as free, Go and pay-as-you-go. The API
accepts the same ids. After bumping OpenCode or editing `container/opencode.json`, run
`pnpm update-models` (needs Docker) to regenerate it. Free models change often. Check each one's data policy in the OpenCode docs: some free
"stealth" models keep prompts to improve the model, while DeepSeek V4.1 Flash Free is
zero-retention.

## Notes

- OpenCode is pinned in `Dockerfile` (`opencode-linux-x64-baseline@1.19.6`). `src/sandbox.ts`
  parses its `--format json` events, so check them when you bump it. Keep the
  `cloudflare/sandbox` image tag equal to the installed `@cloudflare/sandbox` version.
- A running container keeps the image it started with. After a deploy that changes the image,
  stop the sandbox or use a new sandbox name.
- The agent runs with `--auto` (no permission prompts). It can reach only the hosts above, but it
  can push to any repo `GITHUB_TOKEN` allows, so keep that token narrow.
- Add `registry.npmjs.org`-style hosts to `EXTRA_ALLOWED_HOSTS` if the agent needs to install
  packages. Each one is another way for data to leave the sandbox.
- Run `pnpm types` after changing `wrangler.jsonc`.
- `pnpm dev` with containers didn't work on this Linux machine (workerd timed out starting the
  egress proxy before the agent container). `pnpm wrangler dev --enable-containers=false` still
  serves the page and API checks; test the agent on the deployed Worker.
