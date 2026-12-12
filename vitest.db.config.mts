import "dotenv/config";
import { defineConfig } from "vitest/config";

import { testDatabaseUrl } from "./lib/test/global-setup";

// Never the developer's database: a local `_test` one, migrated and seeded fresh by globalSetup.
const url = testDatabaseUrl(process.env);

/**
 * Integration tests that need the seeded database — run with `npm run test:db`.
 * Kept out of `npm test` so the unit suite stays pure.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["**/*.db.test.ts"],
    globalSetup: ["./lib/test/global-setup.ts"],
    setupFiles: ["./lib/test/db-setup.ts"],
    env: { DATABASE_URL: url, DIRECT_URL: url },
    fileParallelism: false,
  },
});
