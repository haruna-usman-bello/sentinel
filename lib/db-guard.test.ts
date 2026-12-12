import { describe, expect, it } from "vitest";

import { isLocalDatabaseUrl } from "@/lib/db-guard";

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
