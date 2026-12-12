import { execFileSync } from "node:child_process";

import { Client, escapeIdentifier } from "pg";

import { isLocalDatabaseUrl } from "../db-guard";

/**
 * The database `npm run test:db` runs on: TEST_DATABASE_URL, or DATABASE_URL
 * with `_test` added to the database name. Throws unless it is local and its
 * name ends in `_test`, so the tests can never reach the developer's data.
 */
export function testDatabaseUrl(env: Record<string, string | undefined>): string {
  let url = env.TEST_DATABASE_URL;
  if (!url) {
    if (!env.DATABASE_URL) throw new Error("Refusing to run DB tests: set TEST_DATABASE_URL or DATABASE_URL.");
    try {
      const derived = new URL(env.DATABASE_URL);
      derived.pathname = `${derived.pathname}_test`;
      url = derived.toString();
    } catch {
      throw new Error("Refusing to run DB tests: DATABASE_URL is not a valid URL.");
    }
  }
  if (!isLocalDatabaseUrl(url)) {
    throw new Error("Refusing to run DB tests: the test database is not local (localhost, 127.0.0.1 or [::1]).");
  }
  if (!databaseName(url).endsWith("_test")) {
    throw new Error("Refusing to run DB tests: the test database name must end in _test.");
  }
  if (env.DATABASE_URL && sameDatabase(url, env.DATABASE_URL)) {
    throw new Error("Refusing to run DB tests: the test database is the one DATABASE_URL uses.");
  }
  return url;
}

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.slice(1));
}

/** Same host, port and database name, whatever the query or credentials. */
function sameDatabase(a: string, b: string): boolean {
  const key = (url: string) => {
    try {
      const u = new URL(url);
      return `${u.hostname}:${u.port || "5432"}/${databaseName(url)}`;
    } catch {
      return url;
    }
  };
  return key(a) === key(b);
}

/** Creates the test database if missing, then migrates and seeds it afresh. */
export default async function setup() {
  const url = testDatabaseUrl(process.env);
  const name = databaseName(url);

  // Connect to the maintenance database on the same guarded host to create ours.
  const admin = new URL(url);
  admin.pathname = "/postgres";
  admin.search = "";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const found = await client.query("select 1 from pg_database where datname = $1", [name]);
    if (found.rowCount === 0) await client.query(`create database ${escapeIdentifier(name)}`);
  } finally {
    await client.end();
  }

  // No `migrate reset`: the seed clears every table itself.
  // dotenv reads either override name; "false" stops .env swapping the test URLs back.
  const env = {
    ...process.env,
    DATABASE_URL: url,
    DIRECT_URL: url,
    DOTENV_OVERRIDE: "false",
    DOTENV_CONFIG_OVERRIDE: "false",
  };
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env, stdio: "inherit" });
  execFileSync("npx", ["prisma", "db", "seed"], { env, stdio: "inherit" });
}
