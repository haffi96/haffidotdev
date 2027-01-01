import { defineConfig } from "vitest/config";

// Separate from vite.config.ts, whose Cloudflare and TanStack Start plugins are for the real Worker build.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { include: ["test/**/*.test.ts"], hookTimeout: 30_000 }
});
