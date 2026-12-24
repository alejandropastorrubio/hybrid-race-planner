import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative paths so the built site works from a GitHub Pages subfolder.
  base: "./",
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
