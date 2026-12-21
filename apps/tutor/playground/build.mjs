// The Worker routes these assets only after checking the owner's session.
import { copyFile, readFile, writeFile } from "node:fs/promises";
const html = await readFile("playground/index.html", "utf8");
await copyFile("playground/style.css", "dist/voice-lab/style.css");
await writeFile(
  "dist/voice-lab/index.html",
  html
    .replace("<head>", '<head><link rel="icon" href="/icon.svg">')
    .replace('href="/style.css"', 'href="/settings/voices/style.css"')
    .replace('src="/client.js"', 'src="/settings/voices/client.js"')
    .replace(
      "<strong>Lingua</strong><span>Private · This computer</span>",
      '<a href="/">← Lingua</a><form action="/settings/voices/logout" method="post"><button name="action" value="logout">Sign out</button></form>',
    )
    .replace("Local Kokoro", "Lingua Kokoro")
    .replace(
      /<p class="billing">[\s\S]*?<\/p>/,
      '<p class="billing">Lingua models run in a private Cloudflare container. Other voices send your phrase to the selected providers and may incur charges. Replays use this tab’s audio.</p>',
    )
    .replace(
      /<details id="setup">[\s\S]*?<\/details>/,
      '<p id="setup" hidden><span id="missing"></span></p>',
    ),
);
