// Optional secrets that `wrangler types` can't see (only required ones are listed in wrangler.jsonc).
interface Env {
  // OpenCode console API key. Without it the free models are used anonymously, with a small
  // shared limit. A free account key raises that; a Go subscription unlocks opencode-go/*.
  OPENCODE_API_KEY?: string;
  // Fine-grained GitHub token: lets the sandbox clone private repos and push branches (added by
  // Outbound), and lets the Worker open pull requests.
  GITHUB_TOKEN?: string;
}
