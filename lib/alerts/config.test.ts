import { afterEach, describe, expect, it, vi } from "vitest";

import { emailConfig, smsConfig } from "@/lib/alerts/config";

vi.mock("server-only", () => ({}));

describe("the alert channel settings", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads a bad address as not configured, without throwing", () => {
    vi.stubEnv("TWILIO_ACCOUNT_SID", "AC1");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "token");
    vi.stubEnv("TWILIO_FROM_NUMBER", "+2340000000");
    vi.stubEnv("TWILIO_API_BASE", "not a url");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("ALERT_FROM_EMAIL", "alerts@example.org");
    vi.stubEnv("RESEND_API_BASE", "ftp://example.org");
    expect(smsConfig()).toBeNull();
    expect(emailConfig()).toBeNull();
  });

  it("refuses plain http to another machine, but allows it to this one", () => {
    vi.stubEnv("TWILIO_ACCOUNT_SID", "AC1");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "token");
    vi.stubEnv("TWILIO_FROM_NUMBER", "+2340000000");
    vi.stubEnv("TWILIO_API_BASE", "http://sms.example.org");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("ALERT_FROM_EMAIL", "alerts@example.org");
    vi.stubEnv("RESEND_API_BASE", "http://mail.example.org");
    expect(smsConfig()).toBeNull();
    expect(emailConfig()).toBeNull();
    vi.stubEnv("RESEND_API_BASE", "http://localhost:4010/");
    expect(emailConfig()?.baseUrl).toBe("http://localhost:4010");
  });

  it("still reads a good setting, with the default address", () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("ALERT_FROM_EMAIL", "alerts@example.org");
    vi.stubEnv("RESEND_API_BASE", "");
    expect(emailConfig()).toEqual({
      apiKey: "re_test",
      from: "alerts@example.org",
      baseUrl: "https://api.resend.com",
    });
  });
});
