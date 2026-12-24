import { readdir, unlink } from "node:fs/promises";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

const worker = "http://localhost:8787";

// Remove prior hashed Vite outputs without touching dist/speech or dist/voice-lab.
const cleanAppAssets: Plugin = {
  name: "lingua-clean-app-assets",
  apply: "build",
  async buildStart() {
    for (const file of await readdir("dist").catch(() => [])) {
      if (/^app(-[\w-]+)?\.(js|css)$/.test(file)) await unlink("dist/" + file).catch(() => {});
    }
  },
};

// The Worker owns the page in production. Forward its lesson cookie during development.
const workerSession: Plugin = {
  name: "lingua-worker-session",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      if (request.url !== "/") return next();
      fetch(worker, { headers: { Cookie: request.headers.cookie ?? "" } })
        .then((page) => {
          const cookies = page.headers.getSetCookie();
          if (cookies.length) response.setHeader("Set-Cookie", cookies);
          return page.body?.cancel();
        })
        .catch(() => server.config.logger.warn("Start the Worker with `pnpm dev:worker`."))
        .finally(next);
    });
  },
};

export default defineConfig({
  plugins: [solid(), tailwindcss(), workerSession, cleanAppAssets],
  build: {
    // The speech and voice scripts add their own files to dist.
    emptyOutDir: false,
    target: "es2022",
    // The page's security policy only allows fonts from files.
    assetsInlineLimit: 0,
    rolldownOptions: {
      // Loaded at runtime from the files that scripts/speech.mjs writes.
      external: /^\/speech\//,
      output: {
        entryFileNames: "app-[hash].js",
        chunkFileNames: "app-[name]-[hash].js",
        assetFileNames: ({ names }) =>
          names[0]?.endsWith(".woff2")
            ? "fonts/[name]-[hash][extname]"
            : "app-[hash][extname]",
      },
    },
  },
  server: {
    proxy: {
      "^/(agents|history|lesson|narrate|settings|speak|speech|transcribe)(/|\\?|$)": {
        target: worker,
        ws: true,
        changeOrigin: true,
        headers: { Origin: worker },
      },
    },
  },
});
