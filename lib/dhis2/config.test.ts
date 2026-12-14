import { afterEach, describe, expect, it, vi } from "vitest";

import { dhis2Config, dhis2Configured } from "@/lib/dhis2/config";

vi.mock("server-only", () => ({}));

describe("the DHIS2 settings", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads a bad address as not configured, without throwing", () => {
    vi.stubEnv("DHIS2_BASE_URL", "not a url");
    vi.stubEnv("DHIS2_PAT", "d2pat_test");
    expect(dhis2Config()).toBeNull();
    expect(dhis2Configured()).toBe(false);
  });

  it("reads an address carrying a username or password as not configured", () => {
    vi.stubEnv("DHIS2_BASE_URL", "https://admin:district@dhis2.example.org");
    vi.stubEnv("DHIS2_PAT", "d2pat_test");
    expect(dhis2Config()).toBeNull();
  });

  it("reads a bad API version as not configured", () => {
    vi.stubEnv("DHIS2_BASE_URL", "https://dhis2.example.org");
    vi.stubEnv("DHIS2_PAT", "d2pat_test");
    vi.stubEnv("DHIS2_API_VERSION", "41/../x");
    expect(dhis2Config()).toBeNull();
  });

  it("still reads a good setting, falling back to a password when the token is blank", () => {
    vi.stubEnv("DHIS2_BASE_URL", "https://dhis2.example.org/");
    vi.stubEnv("DHIS2_PAT", " ");
    vi.stubEnv("DHIS2_USERNAME", "admin");
    vi.stubEnv("DHIS2_PASSWORD", "district");
    vi.stubEnv("DHIS2_API_VERSION", "41");
    expect(dhis2Config()).toEqual({
      baseUrl: "https://dhis2.example.org",
      authorization: `Basic ${Buffer.from("admin:district").toString("base64")}`,
      method: "password",
      version: "41",
    });
  });
});
