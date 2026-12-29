import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative paths so the built site works from a GitHub Pages subfolder.
  base: "./",
  test: {
    include: ["tests/**/*.test.ts"],
    // The accuracy tests simulate hundreds of races. They take 2 to 4 s each on
    // a calm machine and went past the usual 5 s when other work ran on it.
    testTimeout: 60_000,
  },
});
