import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

describe("Better Auth HTTP route", () => {
  // Every auth call is a server-side auth.api call; a mounted route would bypass the sign-in lockout.
  it("is not mounted, so /api/auth/* returns 404", () => {
    expect(existsSync(new URL("../app/api/auth/[...all]/route.ts", import.meta.url))).toBe(false);
    expect(existsSync(new URL("../app/api/auth", import.meta.url))).toBe(false);
  });
});
