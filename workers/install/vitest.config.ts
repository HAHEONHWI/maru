import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "install",
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
