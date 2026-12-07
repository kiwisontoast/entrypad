import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // The obsidian package is types only; tests use a small stand-in.
    alias: { obsidian: fileURLToPath(new URL("./test/obsidian.ts", import.meta.url)) },
  },
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
