import "server-only";

import { z } from "zod";

/**
 * Where case counts come from. The credentials live in the environment;
 * nothing here reaches the browser except the endpoint's address.
 */

export interface Dhis2Config {
  baseUrl: string;
  /** The Authorization header value, already formed. */
  authorization: string;
  /** How that header was formed, for the administrator to see. */
  method: "token" | "password";
  /**
   * Pins requests to one API version, e.g. "41" for /api/41/…. Left unset the
   * server's current version is used, which is simpler but moves under you
   * when the instance is upgraded.
   */
  version: string | null;
}

/** An empty variable counts as unset. */
const blank = (value: string | undefined) => value || undefined;

const Dhis2Env = z.object({
  // No user:pass@ in the address: it is shown to the administrator in the browser.
  baseUrl: z.url({ protocol: /^https?$/ }).refine((url) => {
    // Zod runs this even when the url check failed, so parse without throwing.
    const parsed = URL.parse(url);
    return parsed !== null && !parsed.username && !parsed.password;
  }),
  version: z.string().regex(/^\d+$/).optional(),
  token: z.string().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
});

/**
 * DHIS2 supports both a personal access token and a username and password.
 * A token is preferred and is what the DHIS2 documentation recommends for a
 * script or an integration: it can be restricted to GET, given an expiry, and
 * revoked on its own without touching the account's password. Basic
 * authentication sends the password on every request and the DHIS2 docs warn
 * it "may be deprecated in future versions", so it is the fallback.
 */
export function dhis2Config(): Dhis2Config | null {
  // A bad value reads as "not configured" rather than throwing, so the screens that show it never crash.
  const parsed = Dhis2Env.safeParse({
    baseUrl: blank(process.env.DHIS2_BASE_URL?.trim()),
    version: blank(process.env.DHIS2_API_VERSION?.trim()),
    token: blank(process.env.DHIS2_PAT?.trim()),
    username: blank(process.env.DHIS2_USERNAME),
    password: blank(process.env.DHIS2_PASSWORD),
  });
  if (!parsed.success) return null;
  const { token, username, password } = parsed.data;
  const baseUrl = parsed.data.baseUrl.replace(/\/+$/, "");
  const version = parsed.data.version ?? null;

  if (token) {
    return { baseUrl, authorization: `ApiToken ${token}`, method: "token", version };
  }

  if (username && password) {
    return {
      baseUrl,
      authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
      method: "password",
      version,
    };
  }

  return null;
}

/** True when a live instance is configured; otherwise the held data stands in. */
export function dhis2Configured(): boolean {
  return dhis2Config() !== null;
}

/** The address of an endpoint, honouring a pinned API version. */
export function dhis2Url(config: Dhis2Config, path: string): string {
  const prefix = config.version ? `/api/${config.version}` : "/api";
  return `${config.baseUrl}${prefix}/${path.replace(/^\/+/, "")}`;
}

export const DHIS2_SCHEDULE =
  "Monthly, on the 5th at 06:00 WAT, for the month that has just ended, followed immediately by a detection run";
export const DHIS2_ON_FAILURE =
  "No automatic retry. The DHIS2 screen shows the failure; run the pull again by hand.";
