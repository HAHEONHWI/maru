import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "memory-import",
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});

