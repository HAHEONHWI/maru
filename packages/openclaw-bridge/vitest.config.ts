import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "openclaw-bridge",
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});

