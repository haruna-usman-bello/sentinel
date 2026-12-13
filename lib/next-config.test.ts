import { describe, expect, it } from "vitest";
// @ts-expect-error Next ships no types for its compiled matcher
import { match } from "next/dist/compiled/path-to-regexp";
import nextConfig from "../next.config";

describe("next.config security headers", () => {
  it("does not send X-Powered-By", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("sends the four security headers on every route", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((rule) => rule.source === "/:path*");
    expect(all).toBeDefined();
    const headers = Object.fromEntries(all!.headers.map((h) => [h.key, h.value]));
    expect(headers).toEqual({
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
  });

  it("the headers rule matches pages and /api paths", async () => {
    const rules = await nextConfig.headers!();
    const matches = match(rules[0].source);
    for (const path of ["/", "/sign-in", "/api/cron/ingest", "/a/b/c"]) {
      expect(matches(path), path).toBeTruthy();
    }
  });
});
