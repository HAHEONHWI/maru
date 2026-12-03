import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/*/vitest.config.ts", "apps/*/vitest.config.ts", "workers/*/vitest.config.ts"],
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, "**/.github/**"],
  },
});
