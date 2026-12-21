// Deletes Cloudflare resources left by PR previews: Workers (with their custom domains and
// Durable Objects), container applications and registry images named `haffi-<app>-pr-<N>...`.
//
//   node .github/scripts/prune-previews.mjs --pr 13      remove one PR's previews
//   node .github/scripts/prune-previews.mjs              remove previews of PRs that are not open
//   add --dry-run to only list what would be deleted
//
// Needs CLOUDFLARE_API_TOKEN (or a `wrangler login`) and, without --pr, the gh CLI.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const prArg = args.includes("--pr") ? Number(args[args.indexOf("--pr") + 1]) : undefined;
if (prArg !== undefined && !Number.isInteger(prArg)) throw new Error("--pr needs a PR number");

// Run Wrangler from an app with a pinned version that has the containers commands.
const appDir = fileURLToPath(new URL("../../apps/tutor", import.meta.url));
const wrangler = (...command) =>
  execFileSync("pnpm", ["-s", "wrangler", ...command], {
    cwd: appDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
  });
const json = (...command) => JSON.parse(wrangler(...command, "--json"));

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? "7b90172cb4dfa9ecd9b6582bce068917";
const token = process.env.CLOUDFLARE_API_TOKEN ?? wrangler("auth", "token").trim().split("\n").at(-1);

// Production names never contain `-pr-<digits>`, so this only matches previews.
const previewPr = (name) => {
  const match = /^haffi-[a-z0-9-]+?-pr-(\d+)(?:-[a-z0-9-]+)?$/.exec(name);
  return match ? Number(match[1]) : undefined;
};

let stale;
if (prArg !== undefined) {
  stale = (pr) => pr === prArg;
} else {
  const open = new Set(
    JSON.parse(execFileSync("gh", ["pr", "list", "--state", "open", "--limit", "1000", "--json", "number"], { encoding: "utf8" })).map(
      (pr) => pr.number,
    ),
  );
  console.log(`Open PRs: ${[...open].join(", ") || "none"}`);
  stale = (pr) => !open.has(pr);
}

async function listWorkers() {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = await response.json();
  if (!body.success) throw new Error("Could not list Workers: " + JSON.stringify(body.errors));
  return body.result.map((script) => script.id);
}

function find() {
  return Promise.all([listWorkers(), json("containers", "list", "--per-page", "1000"), json("containers", "images", "list")]).then(
    ([workers, apps, images]) => ({
      workers: workers.filter((name) => previewPr(name) !== undefined && stale(previewPr(name))),
      apps: apps.filter((app) => previewPr(app.name) !== undefined && stale(previewPr(app.name))),
      images: images.filter((image) => previewPr(image.name) !== undefined && stale(previewPr(image.name))),
    }),
  );
}

const describe = ({ workers, apps, images }) => [
  ...workers.map((name) => `Worker ${name}`),
  ...apps.map((app) => `container ${app.name} (${app.id})`),
  ...images.flatMap((image) => image.tags.map((tag) => `image ${image.name}:${tag}`)),
];

const found = await find();
const items = describe(found);
console.log(items.length ? `Stale preview resources:\n  ${items.join("\n  ")}` : "No stale preview resources.");
if (dryRun || !items.length) process.exit(0);

// Workers first so nothing restarts a container while it is being removed. In CI,
// `wrangler delete` leaves the Worker's container applications running, hence the rest.
for (const name of found.workers) wrangler("delete", "--name", name, "--force");
for (const app of found.apps) wrangler("containers", "delete", app.id);
for (const image of found.images) for (const tag of image.tags) wrangler("containers", "images", "delete", `${image.name}:${tag}`);

// Listings lag deletes by a few seconds.
for (let attempt = 1; ; attempt++) {
  const left = describe(await find());
  if (!left.length) break;
  if (attempt === 8) {
    console.error(`Preview resources remain:\n  ${left.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`Waiting for ${left.length} deletion(s) to settle...`);
  await new Promise((resolve) => setTimeout(resolve, 15_000));
}
console.log("All stale preview resources deleted.");
