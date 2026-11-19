import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "sign-in",
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
