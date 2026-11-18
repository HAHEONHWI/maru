import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "maru-server",
    include: ["src/**/*.test.ts", "proofs/**/*.test.ts"],
    environment: "node",
  },
});
