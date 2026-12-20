// Optional secret that `wrangler types` can't see. When set it is passed to OpenCode in the
// container: an OpenCode console key raises the anonymous free-model limit.
interface Env {
  OPENCODE_API_KEY?: string;
}
