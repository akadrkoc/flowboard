import path from "path";
import { defineConfig } from "vitest/config";
import { assertLocalMongoUri } from "./tests/support/localMongo";

assertLocalMongoUri(process.env.MONGODB_URI);

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    // graphql refuses to work when both its ESM and CommonJS copies are loaded.
    server: { deps: { inline: [/@apollo\/server/, /graphql/] } },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts", "tests/support/*.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          globalSetup: "tests/support/globalMongo.ts",
          setupFiles: "tests/support/integrationEnv.ts",
        },
      },
      {
        // Runs dist/server.js, so it needs `npm run build` first.
        extends: true,
        test: {
          name: "server",
          include: ["tests/server/**/*.test.ts"],
          globalSetup: "tests/support/globalMongo.ts",
          testTimeout: 30_000,
          hookTimeout: 40_000,
        },
      },
    ],
  },
});
