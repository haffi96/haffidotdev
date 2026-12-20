import { formatAppTitle, haffiDomain } from "@haffi/shared";

const APP = { name: "OpenCode controls", url: `https://agents.${haffiDomain}/_cloud`, framework: "Containers" };

const button =
  "rounded-lg border border-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-800 disabled:opacity-50";

// GET /_cloud: status plus restart, backup and stop buttons. Restart backs up and stops the
// container, then opens OpenCode, which starts a fresh one from the latest image.
export function controlPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${formatAppTitle(APP)}</title>
<link rel="stylesheet" href="/_cloud/starting.css">
</head>
<body class="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
<main class="mx-auto flex max-w-lg flex-col gap-4 px-6 py-10">
  <h1 class="text-lg font-semibold">OpenCode container</h1>
  <dl id="status" class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-sm"></dl>
  <div class="flex flex-wrap gap-2">
    <button id="restart" class="${button} border-orange-500 text-orange-300">Restart</button>
    <button id="backup" class="${button}">Back up now</button>
    <button id="stop" class="${button}">Stop</button>
    <a href="/" class="${button}">Open OpenCode</a>
  </div>
  <p id="message" class="text-sm text-zinc-400">Restart and Stop back up /data to R2 first.</p>
</main>
<script>
const $ = (id) => document.getElementById(id);
const labels = { running: "Running", ready: "Serving", lastActivity: "Last activity", latestBackup: "Latest backup", nextCheck: "Next idle check" };
function show(status) {
  $("status").replaceChildren(...Object.entries(labels).flatMap(([key, label]) => {
    let value = status[key];
    if (value && typeof value === "object") value = value.at + " (" + Math.round(value.size / 1024) + " KiB)";
    const dt = document.createElement("dt"); dt.className = "text-zinc-500"; dt.textContent = label;
    const dd = document.createElement("dd"); dd.textContent = value === null || value === undefined ? "-" : String(value);
    return [dt, dd];
  }));
}
async function refresh() {
  const response = await fetch("/_cloud/status", { cache: "no-store" });
  if (response.ok) show(await response.json());
}
async function act(path, busyText) {
  for (const id of ["restart", "backup", "stop"]) $(id).disabled = true;
  $("message").textContent = busyText;
  try {
    const response = await fetch(path, { method: "POST" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || response.status);
    return result;
  } finally {
    for (const id of ["restart", "backup", "stop"]) $(id).disabled = false;
    await refresh();
  }
}
$("restart").onclick = async () => {
  try {
    const result = await act("/_cloud/stop", "Backing up and stopping...");
    if (result.stopped === false && result.reason !== "not running") throw new Error("the backup failed, so it kept running; try again");
    $("message").textContent = "Stopped. Starting a fresh container...";
    location.href = "/";
  } catch (error) { $("message").textContent = "Restart failed: " + error.message; }
};
$("backup").onclick = async () => {
  try {
    const result = await act("/_cloud/backup", "Backing up...");
    $("message").textContent = result.saved ? "Saved to R2." : "Nothing to back up: " + result.reason + ".";
  } catch (error) { $("message").textContent = "Backup failed: " + error.message; }
};
$("stop").onclick = async () => {
  try {
    const result = await act("/_cloud/stop", "Backing up and stopping...");
    $("message").textContent = result.stopped ? "Stopped. Open OpenCode to start it again." : "Not stopped: " + (result.reason || "the backup failed; try again") + ".";
  } catch (error) { $("message").textContent = "Stop failed: " + error.message; }
};
refresh();
</script>
</body>
</html>`;
}
