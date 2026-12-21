// Shared Cloudflare access for the cleanup scripts. Needs CLOUDFLARE_API_TOKEN, or a `wrangler login`.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Run Wrangler from an app with a pinned version that has the containers commands.
const appDir = fileURLToPath(new URL("../../apps/tutor", import.meta.url));

export const wrangler = (...command) =>
  execFileSync("pnpm", ["-s", "wrangler", ...command], {
    cwd: appDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
  });

export const wranglerJson = (...command) => JSON.parse(wrangler(...command, "--json"));

export const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? "7b90172cb4dfa9ecd9b6582bce068917";
const token = process.env.CLOUDFLARE_API_TOKEN ?? wrangler("auth", "token").trim().split("\n").at(-1);

/** Workers on the account, with when each was last deployed. */
export async function listWorkers() {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = await response.json();
  if (!body.success) throw new Error("Could not list Workers: " + JSON.stringify(body.errors));
  return body.result.map((script) => ({ name: script.id, modified: new Date(script.modified_on) }));
}

/** The PR number of a preview resource named `haffi-<app>-pr-<N>...`. Production names never match. */
export function previewPr(name) {
  const match = /^haffi-[a-z0-9-]+?-pr-(\d+)(?:-[a-z0-9-]+)?$/.exec(name);
  return match ? Number(match[1]) : undefined;
}

/** Wrangler tags images `wrangler-<build time in base-36 milliseconds>`. */
export function tagTime(tag) {
  const match = /^wrangler-([0-9a-z]+)$/.exec(tag);
  const time = match && new Date(parseInt(match[1], 36));
  return time && !Number.isNaN(time.getTime()) && time.getFullYear() > 2020 ? time : undefined;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
