import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "maru-server",
    include: ["src/**/*.test.ts", "proofs/**/*.test.ts"],
    environment: "node",
    globalSetup: ["./src/test/global-setup.ts"],
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
