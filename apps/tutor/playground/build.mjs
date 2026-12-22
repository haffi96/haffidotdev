import { copyFile, readFile, writeFile } from "node:fs/promises";

// The loopback development tool and the deployed settings page share the comparison controls.
const local = await readFile("playground/index.html", "utf8");
const settings = await readFile("playground/settings.html", "utf8");
const comparison = local
  .slice(local.indexOf('<fieldset id="settings">'), local.indexOf('<p class="billing">'))
  .replace(/<select id="language".*?<\/select>/, "");
await copyFile("playground/style.css", "dist/voice-lab/style.css");
await writeFile(
  "dist/voice-lab/index.html",
  settings
    .replace("<!--comparison-->", comparison + '<section id="models" aria-label="Models"></section>')
    .replace("<!--row-->", local.slice(local.indexOf('<template id="row">'), local.indexOf("</body>"))),
);
