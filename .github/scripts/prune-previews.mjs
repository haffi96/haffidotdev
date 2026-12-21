// Deletes Cloudflare resources left by PR previews: Workers (with their custom domains and
// Durable Objects), container applications and registry images named `haffi-<app>-pr-<N>...`.
//
//   node .github/scripts/prune-previews.mjs --pr 13      remove one PR's previews
//   node .github/scripts/prune-previews.mjs              remove previews of PRs that are not open
//   add --dry-run to only list what would be deleted
//
// Needs CLOUDFLARE_API_TOKEN (or a `wrangler login`) and, without --pr, the gh CLI.
import { execFileSync } from "node:child_process";
import { listWorkers, previewPr, sleep, wrangler, wranglerJson } from "./cloudflare.mjs";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const prArg = args.includes("--pr") ? Number(args[args.indexOf("--pr") + 1]) : undefined;
if (prArg !== undefined && !Number.isInteger(prArg)) throw new Error("--pr needs a PR number");

// Which PR numbers to clean. With --pr only that one; otherwise every PR that is not open.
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
  // An empty answer is the one that would make every preview look stale. If GitHub says
  // nothing is open, keep any PR whose preview was deployed in the last day, in case it is wrong.
  const kept = new Set();
  if (open.size === 0) {
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    for (const worker of await listWorkers()) {
      const pr = previewPr(worker.name);
      if (pr !== undefined && worker.modified.getTime() > dayAgo) kept.add(pr);
    }
    if (kept.size) console.warn(`No open PRs reported. Keeping previews deployed in the last day: PR ${[...kept].join(", ")}`);
  }
  stale = (pr) => !open.has(pr) && !kept.has(pr);
}

const isStale = (name) => previewPr(name) !== undefined && stale(previewPr(name));

async function find() {
  const [workers, apps, images] = await Promise.all([
    listWorkers(),
    wranglerJson("containers", "list", "--per-page", "1000"),
    wranglerJson("containers", "images", "list"),
  ]);
  return {
    workers: workers.map((worker) => worker.name).filter(isStale),
    apps: apps.filter((app) => isStale(app.name)),
    images: images.filter((image) => isStale(image.name)),
  };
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
  await sleep(15_000);
}
console.log("All stale preview resources deleted.");
