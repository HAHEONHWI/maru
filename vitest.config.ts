import { defineConfig } from "vitest/config";

/** Root Vitest workspace: one process for --changed across packages. */
export default defineConfig({
  test: {
    projects: ["packages/*/vitest.config.ts", "apps/desktop/vitest.config.ts"],
  },
});
