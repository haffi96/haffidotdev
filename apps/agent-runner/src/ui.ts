import { formatAppTitle, haffiDomain } from "@haffi/shared";
import { MODELS, type ModelPlan } from "./models";

const APP = { name: "Agent Runner", url: `https://agents.${haffiDomain}`, framework: "OpenCode" };

const PLAN_LABELS: Record<ModelPlan, string> = {
  free: "Free (no subscription)",
  go: "OpenCode Go (subscription)",
  zen: "Pay as you go (OpenCode balance)",
};

const label = "block text-xs font-medium uppercase tracking-wide text-zinc-400";
const input =
  "mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-orange-400 focus:outline-none";
const button =
  "rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-orange-400 disabled:opacity-50";
const secondary =
  "rounded-lg border border-zinc-700 px-4 py-2 text-sm font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50";
const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";

export function renderPage(defaultModel: string): string {
  const options = (Object.keys(PLAN_LABELS) as ModelPlan[])
    .map((plan) => {
      const items = MODELS.filter((model) => model.plan === plan)
        .map((model) => {
          const selected = model.id === defaultModel ? " selected" : "";
          return `<option value="${escapeHtml(model.id)}"${selected}>${escapeHtml(model.name)}</option>`;
        })
        .join("");
      return `<optgroup label="${escapeHtml(PLAN_LABELS[plan])}">${items}</optgroup>`;
    })
    .join("");

  return `<!doctype html>
<html lang="en" class="bg-zinc-950">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(formatAppTitle(APP))}</title>
<link rel="stylesheet" href="/app.css">
</head>
<body class="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
<main class="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-8">
  <header>
    <h1 class="text-2xl font-bold">${escapeHtml(APP.name)}</h1>
    <p class="text-sm text-zinc-400">OpenCode in a Cloudflare container. Paste a repo and a prompt, then run.</p>
  </header>

  <section class="${card} grid gap-3 sm:grid-cols-2">
    <label class="${label}">Runner token
      <input id="token" type="password" autocomplete="current-password" class="${input}" placeholder="RUNNER_TOKEN">
    </label>
    <label class="${label}">Sandbox
      <input id="sandbox" class="${input}" value="agent-1" pattern="[a-z0-9-]+">
    </label>
  </section>

  <section class="${card} flex flex-col gap-3">
    <div class="grid gap-3 sm:grid-cols-[1fr_10rem]">
      <label class="${label}">GitHub repository
        <input id="repo" class="${input}" placeholder="https://github.com/owner/repo">
      </label>
      <label class="${label}">Branch / ref
        <input id="ref" class="${input}" placeholder="default">
      </label>
    </div>
    <p class="text-xs text-zinc-500">Run agent clones it automatically. The sandbox keeps the clone until it stops (30 minutes idle).</p>
  </section>

  <section class="${card} flex flex-col gap-3">
    <label class="${label}">Prompt
      <textarea id="prompt" rows="5" class="${input}" placeholder="Fix the failing test in ..."></textarea>
    </label>
    <label class="${label}">Model
      <select id="model" class="${input}">${options}</select>
    </label>
    <div class="flex flex-wrap gap-2">
      <button id="run" class="${button}">Run agent</button>
      <button id="refresh" class="${secondary}">Refresh</button>
      <button id="diff" class="${secondary}">Show diff</button>
      <button id="stop" class="${secondary}">Stop sandbox</button>
    </div>
  </section>

  <section class="${card} flex flex-col gap-2">
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-semibold">Status</h2>
      <span id="state" class="rounded-full bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300">unknown</span>
    </div>
    <p id="meta" class="text-xs text-zinc-500"></p>
    <ol id="events" class="flex max-h-96 flex-col gap-1 overflow-y-auto font-mono text-xs"></ol>
    <p id="result" class="whitespace-pre-wrap text-sm text-zinc-200"></p>
  </section>

  <section class="${card} flex flex-col gap-3">
    <div class="grid gap-3 sm:grid-cols-2">
      <label class="${label}">Pull request title
        <input id="pr-title" class="${input}" placeholder="Describe the change">
      </label>
      <label class="${label}">Branch (optional)
        <input id="pr-branch" class="${input}" placeholder="agent/...">
      </label>
    </div>
    <div><button id="pr" class="${secondary}">Commit, push and open PR</button></div>
  </section>

  <pre id="output" class="hidden max-h-[32rem] overflow-auto rounded-xl border border-zinc-800 bg-black p-4 font-mono text-xs text-zinc-300"></pre>
</main>
<script>
${CLIENT_SCRIPT}
</script>
</body>
</html>`;
}

// Plain browser JS. Everything from the server is rendered with textContent.
const CLIENT_SCRIPT = `
const $ = (id) => document.getElementById(id);
const stateColors = {
  running: "bg-sky-900 text-sky-200",
  succeeded: "bg-emerald-900 text-emerald-200",
  failed: "bg-red-900 text-red-200",
  lost: "bg-amber-900 text-amber-200",
};
for (const id of ["token", "sandbox", "repo", "ref", "model"]) {
  const saved = localStorage.getItem("agent-runner:" + id);
  // A saved model that is no longer offered leaves the select on the default.
  if (saved && (id !== "model" || [...$(id).options].some((option) => option.value === saved))) $(id).value = saved;
  $(id).addEventListener("change", () => localStorage.setItem("agent-runner:" + id, $(id).value));
}
let timer;

async function api(path, init = {}) {
  const response = await fetch("/api/sandboxes/" + encodeURIComponent($("sandbox").value.trim()) + path, {
    ...init,
    headers: { authorization: "Bearer " + $("token").value, "content-type": "application/json" },
  });
  const type = response.headers.get("content-type") || "";
  const body = type.includes("json") ? await response.json() : await response.text();
  if (!response.ok) throw new Error(typeof body === "string" ? body : body.error || JSON.stringify(body));
  return body;
}

function show(text) {
  $("output").textContent = text;
  $("output").classList.toggle("hidden", !text);
}

async function busy(button, action) {
  button.disabled = true;
  try { await action(); } catch (error) { show("Error: " + error.message); } finally { button.disabled = false; }
}

function render(task) {
  const state = task.state || "none";
  $("state").textContent = state;
  $("state").className = "rounded-full px-2 py-0.5 text-xs " + (stateColors[state] || "bg-zinc-800 text-zinc-300");
  const parts = [];
  if (task.model) parts.push(task.model);
  if (task.startedAt) parts.push("started " + new Date(task.startedAt).toLocaleTimeString());
  if (task.steps) parts.push(task.steps + " steps");
  if (task.cost) parts.push("$" + task.cost.toFixed(4));
  $("meta").textContent = parts.join(" · ");
  $("events").replaceChildren(...(task.recent || []).map((event) => {
    const item = document.createElement("li");
    item.className = event.kind === "tool" ? "text-sky-300" : event.kind === "error" ? "text-red-300" : "text-zinc-300";
    item.textContent = (event.kind === "tool" ? "▸ " : event.kind === "error" ? "✕ " : "") + event.text;
    return item;
  }));
  $("events").scrollTop = $("events").scrollHeight;
  $("result").textContent = task.result || task.error || "";
  clearTimeout(timer);
  if (state === "running") timer = setTimeout(refresh, 3000);
}

async function refresh() {
  try {
    const status = await api("");
    render(status.task);
    if (status.repository && !$("repo").value) $("repo").value = "https://github.com/" + status.repository.owner + "/" + status.repository.name;
  } catch (error) { show("Error: " + error.message); }
}

$("run").onclick = () => busy($("run"), async () => {
  const body = { prompt: $("prompt").value, model: $("model").value };
  if ($("repo").value.trim()) {
    body.repository = { url: $("repo").value.trim() };
    if ($("ref").value.trim()) body.repository.ref = $("ref").value.trim();
  }
  show("Starting... a cold sandbox boots and clones first, which can take a minute.");
  await api("/task", { method: "POST", body: JSON.stringify(body) });
  show("");
  await refresh();
});
$("refresh").onclick = () => busy($("refresh"), refresh);
$("diff").onclick = () => busy($("diff"), async () => show((await api("/diff")) || "(no changes)"));
$("stop").onclick = () => busy($("stop"), async () => {
  if (!confirm("Stop this sandbox? Its clone and any uncommitted changes are deleted.")) return;
  await api("/stop", { method: "POST" });
  show("Stopped.");
  await refresh();
});
$("pr").onclick = () => busy($("pr"), async () => {
  const body = { title: $("pr-title").value.trim() };
  if ($("pr-branch").value.trim()) body.branch = $("pr-branch").value.trim();
  const result = await api("/pull-request", { method: "POST", body: JSON.stringify(body) });
  show("Opened " + result.url + " from " + result.branch);
});
if ($("token").value) refresh();
`;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
