import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // graphql refuses to work when both its ESM and CommonJS copies are loaded.
    server: { deps: { inline: [/@apollo\/server/, /graphql/] } },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
