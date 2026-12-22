// Workers parse their main script in full on every start, and the OpenCode SDK is 85% of
// ours. Bundle it separately so it's only parsed when a lesson imports it. Wrangler runs
// this before each build and uploads the result as its own module.
import { execFileSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const outdir = join(root, ".wrangler/opencode");
execFileSync(
  "wrangler",
  ["deploy", "--dry-run", "--config", join(root, "opencode/wrangler.jsonc"), "--outdir", outdir],
  { stdio: ["ignore", "ignore", "inherit"] },
);
await copyFile(join(outdir, "index.js"), join(root, "src/opencode-sdk.mjs"));
