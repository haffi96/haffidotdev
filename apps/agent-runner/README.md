# OpenCode on Cloudflare

The official OpenCode web UI at `https://agents.haffi.dev`, running in a Cloudflare container
that starts when you open it and stops when you're idle. Nothing to provision, and nothing runs
(or costs) while you're away. Sessions, settings and workspace files survive restarts.

```txt
Browser ──Cloudflare Access (your email only)──▶ Worker (src/index.ts, checks the Access JWT)
                                                   └─▶ Durable Object "default" (one personal instance)
                                                         └─▶ Container: opencode serve (API + web UI) on :4096
                                                               /data ⇄ R2 bucket haffi-agent-runner-backups
```

- **Sign-in:** Cloudflare Access lets only the emails in its policy through. The Worker also
  verifies the Access token and rejects everything if Access isn't configured, so it fails
  closed. Behind that, OpenCode's own password is generated and held by the Durable Object;
  you never see it.
- **On demand:** opening the page on a stopped instance shows "Starting OpenCode" while the
  container boots and restores `/data` (under a minute), then reloads into OpenCode. It stops
  after `IDLE_MINUTES` (20) with no requests and no running agent; a long agent run keeps it
  alive with no browser open.
- **Persistence:** `/data/home` is `$HOME` (session database, `~/.config/opencode`, `/connect`
  logins, git config, SSH keys) and `/data/workspace` is where projects go. `/data` is saved
  to R2 every `CHECKPOINT_MINUTES` (5) while in use and once more before shutdown, with a
  consistent `sqlite3 .backup` copy of the database. `node_modules/` and caches are not saved.
- **Agent context:** `container/cloudflare.md` is loaded into every session (via `instructions`
  in `container/opencode.json`), telling the agent what persists, which tools exist and what
  it can't do here. Your own `~/.config/opencode/AGENTS.md` still applies on top.
- **Models:** OpenCode's free models work without any key. Set `OPENCODE_API_KEY` (free
  OpenCode account) for a higher free limit, or log in to providers with `/connect`.

## Setup

### 1. Cloudflare Access

In the Cloudflare dashboard, open **Zero Trust** (first time: pick a team name and the Free
plan).

1. **Access › Applications › Add an application › Self-hosted.**
   Name it OpenCode, and add the public hostname `agents.haffi.dev`.
2. Add a policy: **Action** Allow, **Include › Emails** with your email (add more emails, or
   use **Emails ending in**, to let others in). Only these people can reach anything here.
3. Login method: the default one-time PIN emails you a code. Add Google or GitHub under
   **Settings › Authentication** if you prefer.
4. Save, then copy two values into `vars` in `wrangler.jsonc`:
   - `ACCESS_AUD`: the application's **Application Audience (AUD) Tag** (Overview tab).
   - `ACCESS_TEAM_DOMAIN`: your team domain, `<team>.cloudflareaccess.com`
     (**Settings › Team name and domain**).

Until both are set, the Worker answers every request with 503.

### 2. Secrets (optional)

Set as GitHub repository secrets; each deploy copies them to the Worker, which passes them to
OpenCode:

```sh
gh secret set AGENT_RUNNER_OPENCODE_API_KEY   # OpenCode console key
gh secret set AGENT_RUNNER_GITHUB_TOKEN       # for git push / gh in the container
```

The GitHub token is visible to the agent, so make it a fine-grained token limited to the repos
you work on. Deploys add secrets but never delete them: `pnpm wrangler secret delete <NAME>`.

### 3. Deploy

Push to `main` (or run the **Deploy agent-runner** workflow). It creates the R2 bucket if
needed, builds the image and deploys. The `CLOUDFLARE_API_TOKEN` secret needs permission for
Workers, Containers and R2.

## Use

Open `https://agents.haffi.dev`, sign in through Access, and use OpenCode. Clone repos into
`/data/workspace` from OpenCode's terminal or let the agent do it.

`https://agents.haffi.dev/_cloud` shows the instance status with **Restart**, **Back up now** and
**Stop** buttons. Restart backs up, stops the container and opens OpenCode again, which starts a
fresh container on the latest deployed image. The page calls these endpoints (same Access sign-in;
POSTs must come from the site itself):

```txt
GET  /_cloud          control page
GET  /_cloud/status   running, ready, last activity, backups
POST /_cloud/backup   save to R2 now
POST /_cloud/stop     back up and stop now
```

## Notes

- Terminal clients (`opencode attach`) can't pass the Access login. Use the web UI, or add an
  Access service token and send its headers.
- A stopped instance isn't woken by event-stream reconnects from a forgotten tab. Reload the
  page to wake it.
- The R2 bucket keeps the latest and previous backup. Deleting both resets the instance.
- Bump the OpenCode version in `Dockerfile` deliberately. Keep the `cloudflare/sandbox` image
  tag equal to the installed `@cloudflare/sandbox` version.
- `pnpm dev` with containers didn't work on this Linux machine (workerd timed out starting the
  container's egress proxy). `pnpm wrangler dev --enable-containers=false` still runs the
  Worker, which answers 503 until Access is configured.
- Run `pnpm types` after changing `wrangler.jsonc`.
