# Environment: OpenCode in a Cloudflare Container

You are running in an on-demand Cloudflare Container, not on a normal machine.

- Linux (Alpine), running as root. 1/2 vCPU, 4 GiB RAM, 8 GB disk: avoid heavy builds and large files.
- The container starts when the user opens OpenCode and stops after ~20 idle minutes.
- Only `/data` persists. It is backed up to R2 every few minutes and before shutdown, then restored on start.
  - Projects live in `/data/workspace`. `$HOME` is `/data/home`.
  - Everything outside `/data` (`apk add` packages, global installs, `/tmp`) is lost on restart.
  - `node_modules` and package caches are not backed up: reinstall dependencies after a restart.
- Tools: git, gh, node, npm, pnpm, python3 (3.14), uv, rg, jq, sqlite3, curl, bash. Use uv for Python projects. Install others with `apk add` (temporary).
- Git has no GitHub credentials: public repos clone over HTTPS, but you can't push. Commit locally instead.
- Only OpenCode is reachable from the user's browser. Dev servers you start can't be opened by the user; test them with curl.
