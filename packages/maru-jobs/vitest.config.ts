import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "maru-jobs",
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
