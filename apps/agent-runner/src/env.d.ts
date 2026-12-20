// Optional secrets that `wrangler types` can't see. Each one that is set is passed to OpenCode
// in the container (see PASSTHROUGH_ENV in src/index.ts).
interface Env {
  // OpenCode console key: raises the anonymous free-model limit, and unlocks Go if subscribed.
  OPENCODE_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  // For git and the GitHub CLI inside the container (also exported as GH_TOKEN).
  GITHUB_TOKEN?: string;
}
