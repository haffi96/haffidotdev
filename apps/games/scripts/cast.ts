/** Sculpts the riders and saves them where the site can load them. Skips riders that have not changed. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread, Worker, workerData } from "node:worker_threads";
import { CAST, RIDER_IDS, type RiderId } from "../../../libraries/engine/src/rider/cast.ts";
import { encodeGlb } from "../../../libraries/engine/src/rider/glb.ts";
import { sculpt } from "../../../libraries/engine/src/rider/sculpt.ts";
import { skeletonFor } from "../../../libraries/engine/src/rider/skeleton.ts";

const out = resolve(import.meta.dirname, "../public/cast");
const source = resolve(import.meta.dirname, "../../../libraries/engine/src/rider");

if (isMainThread) {
  mkdirSync(out, { recursive: true });
  const code = ["sculpt.ts", "sdf.ts", "simplify.ts", "skeleton.ts", "glb.ts", "strands.ts", "landmarks.ts", "face.ts"].map((f) => readFileSync(join(source, f), "utf8")).join("");
  for (const id of RIDER_IDS) {
    const { colors: _, name: _name, style: _style, ...shape } = CAST[id];
    const digest = createHash("sha256").update(code).update(JSON.stringify(shape)).digest("hex");
    const stamp = join(out, `${id}.stamp`);
    if (existsSync(stamp) && existsSync(join(out, `${id}.glb`)) && readFileSync(stamp, "utf8") === digest) continue;
    new Worker(fileURLToPath(import.meta.url), { workerData: { id, digest } });
  }
} else {
  const { id, digest } = workerData as { id: RiderId; digest: string };
  const started = performance.now();
  const mesh = await sculpt(CAST[id]);
  const file = encodeGlb(mesh, id, skeletonFor(CAST[id].build));
  writeFileSync(join(out, `${id}.glb`), file);
  writeFileSync(join(out, `${id}.stamp`), digest);
  console.log(`${id}: ${mesh.indices.length / 3} triangles, ${Math.round(file.length / 1024)} KB, ${((performance.now() - started) / 1000).toFixed(1)} s`);
}
