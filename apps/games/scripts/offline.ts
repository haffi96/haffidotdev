/** Generate a service worker for exactly this Vite build, including the
 * models (their public URLs stay stable across changes to the sculpt). */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

const files = readdirSync("dist", { recursive: true, encoding: "utf8" })
  .filter(path => /\.(?:woff2|jpg|webp|bin|glb|js|css|png|webmanifest|html)$/.test(path) && path !== "sw.js")
  .map(path => "/" + path.replaceAll("\\", "/")).sort();
const source = readFileSync("scripts/worker.js", "utf8");
const hash = createHash("sha256").update(source);
for (const path of files) hash.update(path).update(readFileSync("dist" + path));
writeFileSync("dist/sw.js", "const version = " + JSON.stringify(hash.digest("hex").slice(0, 16)) +
  ";\nconst files = " + JSON.stringify(files) + ";\n" + source);
