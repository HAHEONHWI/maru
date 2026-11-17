import { defineConfig } from "vitest/config";
import { DurationSequencer, TimingsReporter } from "vitest-shard-balancer";

/**
 * Root Vitest workspace: one process for --changed / --shard across packages.
 * DurationSequencer reads .vitest-timings.json (refreshed on main via blob merge).
 */
export default defineConfig({
  test: {
    projects: ["packages/*/vitest.config.ts", "apps/desktop/vitest.config.ts"],
    sequence: { sequencer: DurationSequencer },
    reporters: ["default", new TimingsReporter()],
  },
});
