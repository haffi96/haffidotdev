import { formatAppTitle, haffiDomain } from "@haffi/shared";

const APP = { name: "OpenCode", url: `https://agents.${haffiDomain}`, framework: "Containers" };

// Shown instead of a blank, minute-long page load while a cold container boots and restores
// its backup. It polls the status endpoint and reloads into OpenCode once it is serving.
export function startingPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${formatAppTitle(APP)}</title>
<link rel="stylesheet" href="/_cloud/starting.css">
</head>
<body class="flex min-h-screen items-center justify-center bg-zinc-950 text-zinc-100 antialiased">
<main class="flex max-w-sm flex-col items-center gap-4 px-6 text-center">
  <div class="size-10 animate-spin rounded-full border-4 border-zinc-800 border-t-orange-400"></div>
  <h1 class="text-lg font-semibold">Starting OpenCode</h1>
  <p id="status" class="text-sm text-zinc-400">Booting the container and restoring your sessions. This takes under a minute.</p>
</main>
<script>
const started = Date.now();
async function poll() {
  try {
    const response = await fetch("/_cloud/status", { cache: "no-store" });
    if (response.ok && (await response.json()).ready) return location.reload();
    if (!response.ok) document.getElementById("status").textContent = "Status check failed (" + response.status + "). Retrying...";
  } catch {}
  if (Date.now() - started > 180000) {
    document.getElementById("status").textContent = "This is taking longer than usual. Reload to try again.";
    return;
  }
  setTimeout(poll, 2000);
}
setTimeout(poll, 2000);
</script>
</body>
</html>`;
}
