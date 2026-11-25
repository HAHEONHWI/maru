import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "google-mcp",
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
