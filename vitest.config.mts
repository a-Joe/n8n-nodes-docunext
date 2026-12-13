import { createRequire } from "node:module";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  // Exercise the CommonJS entry point loaded by the compiled node.
  resolve: { alias: { "n8n-workflow": createRequire(import.meta.url).resolve("n8n-workflow") } },
  test: { include: ["test/**/*.test.mts"] },
});
