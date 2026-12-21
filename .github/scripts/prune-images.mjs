// Deletes old container image tags of production Workers while keeping every image that the
// live deployment or a rollback could need.
//
//   node .github/scripts/prune-images.mjs --dry-run    show what is kept and why
//   node .github/scripts/prune-images.mjs              delete the rest
//
// A tag is kept if any of these hold:
//   - its digest is pinned by the deployed version or any version `wrangler rollback` lists
//   - it is one of the newest KEEP_NEWEST builds of its image
//   - it was built less than KEEP_DAYS ago (covers a deploy whose version is not uploaded yet)
//   - it is not a `wrangler-<time>` tag, i.e. someone tagged it by hand
// Only images that a production Worker version references are considered; previews are
// handled by prune-previews.mjs. Any lookup that fails stops the run before deleting.
import { accountId, listWorkers, previewPr, tagTime, wrangler, wranglerJson } from "./cloudflare.mjs";

const KEEP_NEWEST = 3;
const KEEP_DAYS = 7;
const dryRun = process.argv.includes("--dry-run");

// repository -> Map(digest -> why it is pinned)
const pinned = new Map();
const pin = (repository, digest, reason) => {
  if (!pinned.has(repository)) pinned.set(repository, new Map());
  if (!pinned.get(repository).has(digest)) pinned.get(repository).set(digest, reason);
};

// registry.cloudflare.com/<account>/<repository>@sha256:<digest>
function parseImage(reference) {
  const match = /^[^/]+\/([^/]+)\/([^@:]+)@(sha256:[0-9a-f]{64})$/.exec(reference);
  if (!match || match[1] !== accountId) throw new Error(`Unexpected image reference ${reference}`);
  return { repository: match[2], digest: match[3] };
}

const imagesOf = (version) =>
  (version.resources?.script_runtime?.containers ?? []).flatMap((container) => [
    ...Object.values(container.images ?? {}),
    ...(container.image ? [container.image] : []),
  ]);

for (const { name } of await listWorkers()) {
  if (previewPr(name) !== undefined) continue;
  const versions = wranglerJson("versions", "list", "--name", name);
  const deployed = new Set(wranglerJson("deployments", "status", "--name", name).versions.map((v) => v.version_id));
  const ids = [...new Set([...deployed, ...versions.map((v) => v.id)])];
  // Workers without containers in their latest version are skipped; their old images, if
  // any, are unreferenced below and so never deleted.
  const latest = versions.reduce((a, b) => (a.metadata.created_on > b.metadata.created_on ? a : b));
  if (!imagesOf(wranglerJson("versions", "view", latest.id, "--name", name)).length) continue;
  for (const id of ids) {
    const role = deployed.has(id) ? "live" : "rollback";
    for (const reference of imagesOf(wranglerJson("versions", "view", id, "--name", name))) {
      const { repository, digest } = parseImage(reference);
      pin(repository, digest, `${role} ${name} version ${id.slice(0, 8)}`);
    }
  }
}

// Read each tag's digest from the registry.
const credentials = wranglerJson("containers", "registries", "credentials", "--pull", "--expiration-minutes", "10");
const auth = "Basic " + Buffer.from(`v1:${credentials.password}`).toString("base64");
async function digestOf(repository, tag) {
  const response = await fetch(`https://${credentials.registry_host}/v2/${accountId}/${repository}/manifests/${tag}`, {
    method: "HEAD",
    headers: {
      authorization: auth,
      accept: "application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json",
    },
  });
  const digest = response.headers.get("docker-content-digest");
  if (!response.ok || !digest) throw new Error(`Could not read the digest of ${repository}:${tag} (${response.status})`);
  return digest;
}

const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
const doomed = [];
for (const image of wranglerJson("containers", "images", "list")) {
  const pins = pinned.get(image.name);
  if (!pins) continue;
  const newest = image.tags
    .filter(tagTime)
    .sort((a, b) => tagTime(b) - tagTime(a))
    .slice(0, KEEP_NEWEST);
  console.log(`\n${image.name}`);
  for (const tag of image.tags) {
    const time = tagTime(tag);
    const digest = await digestOf(image.name, tag);
    const keep = pins.has(digest)
      ? pins.get(digest)
      : !time
        ? "tagged by hand"
        : newest.includes(tag)
          ? `newest ${KEEP_NEWEST}`
          : time.getTime() > cutoff
            ? `under ${KEEP_DAYS} days old`
            : undefined;
    const built = time ? time.toISOString().slice(0, 16).replace("T", " ") : "                ";
    console.log(`  ${keep ? "keep  " : "delete"}  ${tag.padEnd(18)} ${built}  ${digest.slice(7, 19)}  ${keep ?? ""}`);
    if (!keep) doomed.push(`${image.name}:${tag}`);
  }
}

console.log(`\n${doomed.length} tag(s) to delete.`);
if (dryRun) process.exit(0);
for (const image of doomed) wrangler("containers", "images", "delete", image);
