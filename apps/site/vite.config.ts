import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { referencePages } from "./src/docs/plugin.js";

const root = import.meta.dirname;

// ENTRYPAD_PROFILE=1 builds against React's profiling bundle so the spike's
// <Profiler> reports real render times from optimised code. The e2e perf
// tests use it; normal builds don't.
const profile = process.env.ENTRYPAD_PROFILE === "1";

// Development pages (the drag spike, the font test, the visuals page, the Markdown test and the touch probe) are for the team only.
// `vite dev` serves them as usual; production builds leave them out unless
// ENTRYPAD_INTERNAL=1. The e2e build (ENTRYPAD_PROFILE=1) includes them.
const internal = profile || process.env.ENTRYPAD_INTERNAL === "1";

export default defineConfig({
  plugins: [
    react(),
    referencePages({
      shorthand: resolve(root, "../../docs/shorthand.md"),
      components: resolve(root, "../../docs/components.md"),
      finance: resolve(root, "../../docs/finance.md"),
      intermediate: resolve(root, "../../docs/intermediate.md"),
      managerial: resolve(root, "../../docs/managerial.md"),
    }),
  ],
  resolve: {
    alias: profile ? [{ find: /^react-dom\/client$/, replacement: "react-dom/profiling" }] : [],
  },
  // The e2e build lets the browser tests make a part of a page fail on purpose (src/faults.ts),
  // and turn the usage counts on away from the live site (src/metrics.ts).
  define: { __ENTRYPAD_FAULTS__: JSON.stringify(profile), __ENTRYPAD_E2E__: JSON.stringify(profile) },
  build: {
    outDir: profile ? "dist-profile" : "dist",
    rollupOptions: {
      input: {
        // The public site.
        main: resolve(root, "index.html"),
        editor: resolve(root, "editor/index.html"),
        embed: resolve(root, "embed/index.html"),
        docs: resolve(root, "docs/index.html"),
        components: resolve(root, "docs/components/index.html"),
        finance: resolve(root, "docs/finance/index.html"),
        intermediate: resolve(root, "docs/intermediate/index.html"),
        managerial: resolve(root, "docs/managerial/index.html"),
        // Development pages, for the team only.
        ...(internal && {
          spike: resolve(root, "spike/index.html"),
          fonts: resolve(root, "fonts/index.html"),
          visuals: resolve(root, "visuals/index.html"),
          dev: resolve(root, "dev/index.html"),
          markdown: resolve(root, "markdown/index.html"),
          touchProbe: resolve(root, "touch-probe/index.html"),
        }),
      },
    },
  },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
});
