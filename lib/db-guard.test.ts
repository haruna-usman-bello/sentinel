import { describe, expect, it } from "vitest";

import { isLocalDatabaseUrl, seedRefusal } from "@/lib/db-guard";

describe("isLocalDatabaseUrl", () => {
  it.each([
    "postgresql://u:p@db.example.com:5432/x",
    "postgresql://u:p@localhost.evil.com/x",
    "postgresql://u:p@localhost/db?host=prod.example.com",
    "postgresql://u:p@localhost/db?hostaddr=10.0.0.1",
    "not a url",
    "postgresql://localhost@evil.com/x",
    "postgresql://u:p@%6cocalhost/x",
    " postgresql://u:p@localhost/x",
    "\tpostgresql://u:p@localhost/x",
    "postgresql://u:p@localhost/x\n",
    "postgresql://u:p@local\thost/x",
  ])("refuses %s", (url) => {
    expect(isLocalDatabaseUrl(url)).toBe(false);
  });

  it.each([
    "postgresql://u:p@localhost:5432/x",
    "postgresql://u:p@127.0.0.1:5432/x",
    "postgresql://u:p@[::1]:5432/x",
    "postgresql://u:p@localhost:5432/x?schema=public",
    "postgresql://u:p@127.0.0.1/x?schema=public",
    "postgresql://u:p@[::1]/x?schema=public",
    "postgres://u:p@localhost:5432/x",
    // URL normalises the long IPv6 loopback to [::1]; it is still this machine.
    "postgresql://u:p@[0:0:0:0:0:0:0:1]/x",
  ])("allows %s", (url) => {
    expect(isLocalDatabaseUrl(url)).toBe(true);
  });
});

describe("seedRefusal", () => {
  const local = "postgresql://u:p@localhost:5432/x";
  const remote = "postgresql://u:p@db.example.com:5432/x";

  it("refuses when .env sets SEED_ALLOW_REMOTE, even after the Prisma CLI copied it into the environment", () => {
    const env = { DATABASE_URL: remote, SEED_ALLOW_REMOTE: "1" };
    expect(seedRefusal(env, { SEED_ALLOW_REMOTE: "1" })).toMatch(/\.env file/);
  });

  it("refuses when only .env sets SEED_ALLOW_REMOTE", () => {
    expect(seedRefusal({ DATABASE_URL: local }, { SEED_ALLOW_REMOTE: "1" })).toMatch(/\.env file/);
  });

  it("refuses when .env defines SEED_ALLOW_REMOTE with any value", () => {
    expect(seedRefusal({ DATABASE_URL: local }, { SEED_ALLOW_REMOTE: "" })).toMatch(/\.env file/);
  });

  it("allows a remote database when only the shell sets SEED_ALLOW_REMOTE=1", () => {
    const env = { DATABASE_URL: remote, DIRECT_URL: remote, SEED_ALLOW_REMOTE: "1" };
    expect(seedRefusal(env, { DATABASE_URL: remote })).toBeNull();
  });

  it("allows local URLs, with or without DIRECT_URL and a .env file", () => {
    expect(seedRefusal({ DATABASE_URL: local }, undefined)).toBeNull();
    expect(seedRefusal({ DATABASE_URL: local, DIRECT_URL: local }, { DATABASE_URL: local })).toBeNull();
  });

  it("refuses a remote DATABASE_URL without the flag", () => {
    expect(seedRefusal({ DATABASE_URL: remote }, undefined)).toMatch(/DATABASE_URL is not a local database/);
  });

  it("refuses a remote DIRECT_URL without the flag", () => {
    expect(seedRefusal({ DATABASE_URL: local, DIRECT_URL: remote }, undefined)).toMatch(
      /DIRECT_URL is not a local database/,
    );
  });

  it("refuses a missing DATABASE_URL", () => {
    expect(seedRefusal({}, undefined)).toMatch(/DATABASE_URL/);
  });

  it("refuses a flag other than exactly 1", () => {
    expect(seedRefusal({ DATABASE_URL: remote, SEED_ALLOW_REMOTE: "true" }, undefined)).toMatch(/DATABASE_URL/);
  });

  it("refuses a local URL with edge whitespace or a control character", () => {
    expect(seedRefusal({ DATABASE_URL: ` ${local}` }, undefined)).toMatch(/DATABASE_URL/);
    expect(seedRefusal({ DATABASE_URL: local, DIRECT_URL: `${local}\n` }, undefined)).toMatch(/DIRECT_URL/);
  });
});

describe("seedRefusal: dotenv path and key case", () => {
  const local = "postgresql://u:p@localhost:5432/x";
  const remote = "postgresql://u:p@db.example.com:5432/x";

  it.each(["DOTENV_PATH", "DOTENV_CONFIG_PATH"])("refuses when %s is set, even with the shell flag", (name) => {
    const env = { DATABASE_URL: remote, SEED_ALLOW_REMOTE: "1", [name]: "/nonexistent" };
    expect(seedRefusal(env, {})).toMatch(/DOTENV_PATH or DOTENV_CONFIG_PATH/);
    expect(seedRefusal({ DATABASE_URL: local, [name]: "" }, undefined)).toMatch(/DOTENV_PATH/);
  });

  it.each(["seed_allow_remote", "Seed_Allow_Remote"])("refuses a .env key %s in any case", (key) => {
    expect(seedRefusal({ DATABASE_URL: local }, { [key]: "1" })).toMatch(/\.env file/);
  });
});
