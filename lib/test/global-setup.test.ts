import { describe, expect, it } from "vitest";

import { testDatabaseUrl } from "./global-setup";

describe("testDatabaseUrl", () => {
  it("adds _test to the database name and keeps the query", () => {
    const url = testDatabaseUrl({ DATABASE_URL: "postgresql://u:p@localhost:5432/sentinel?schema=public" });
    expect(url).toBe("postgresql://u:p@localhost:5432/sentinel_test?schema=public");
  });

  it("prefers TEST_DATABASE_URL", () => {
    const url = testDatabaseUrl({
      DATABASE_URL: "postgresql://u:p@localhost:5432/sentinel",
      TEST_DATABASE_URL: "postgresql://u:p@127.0.0.1:5432/other_test",
    });
    expect(url).toBe("postgresql://u:p@127.0.0.1:5432/other_test");
  });

  it("refuses a remote host", () => {
    expect(() => testDatabaseUrl({ DATABASE_URL: "postgresql://u:p@db.example.com:5432/sentinel" })).toThrow(
      /not local/,
    );
  });

  it("refuses a name without _test", () => {
    expect(() => testDatabaseUrl({ TEST_DATABASE_URL: "postgresql://u:p@localhost:5432/sentinel" })).toThrow(/_test/);
  });

  it("refuses the developer database itself", () => {
    expect(() =>
      testDatabaseUrl({
        DATABASE_URL: "postgresql://u:p@localhost:5432/dev_test?schema=public",
        TEST_DATABASE_URL: "postgresql://u:p@localhost/dev_test",
      }),
    ).toThrow(/DATABASE_URL uses/);
  });

  it("refuses when no URL is set", () => {
    expect(() => testDatabaseUrl({})).toThrow(/Refusing/);
  });

  it("refuses a name that only contains _test, and an invalid DATABASE_URL", () => {
    expect(() => testDatabaseUrl({ TEST_DATABASE_URL: "postgresql://u:p@localhost:5432/_test_sentinel" })).toThrow(/_test/);
    expect(() => testDatabaseUrl({ DATABASE_URL: "not a url" })).toThrow(/Refusing/);
  });
});
