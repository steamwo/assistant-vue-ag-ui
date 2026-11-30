import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/upstream/**/*.test.ts"],
    environment: "node",
  },
});
