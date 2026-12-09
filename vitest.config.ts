import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: ".",
    include: ["games/**/*.test.ts", "server/**/*.test.ts", "shared/**/*.test.ts", "client/src/games/**/*.test.ts"],
  },
});
