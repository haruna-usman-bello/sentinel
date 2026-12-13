import "server-only";

import { z } from "zod";

import { isLocalHostname } from "@/lib/db-guard";

/**
 * How an alert leaves the building. Both channels are optional and
 * independent: a deployment may have SMS and no email, or neither. Where a
 * channel is not configured its alerts are recorded and marked `skipped`,
 * never silently dropped and never pretended to have been sent.
 */

export interface SmsConfig {
  accountSid: string;
  authToken: string;
  from: string;
  /** Override for an aggregator that speaks the same API from another host. */
  baseUrl: string;
}

export interface EmailConfig {
  apiKey: string;
  from: string;
  baseUrl: string;
}

/** An empty variable counts as unset. */
const blank = (value: string | undefined) => value || undefined;
// Plain http would send the token or key in the clear; only this machine is spared.
const address = z
  .url({ protocol: /^https?$/ })
  .refine((url) => {
    // Zod runs this even when the url check failed, so parse without throwing.
    const parsed = URL.parse(url);
    return parsed !== null && (parsed.protocol === "https:" || isLocalHostname(parsed.hostname));
  })
  .transform((url) => url.replace(/\/+$/, ""));

const SmsEnv = z.object({
  accountSid: z.string(),
  authToken: z.string(),
  from: z.string(),
  baseUrl: address,
});

const EmailEnv = z.object({ apiKey: z.string(), from: z.string(), baseUrl: address });

// A bad value reads as "not configured" rather than throwing; its alerts are then marked skipped.
export function smsConfig(): SmsConfig | null {
  const parsed = SmsEnv.safeParse({
    accountSid: blank(process.env.TWILIO_ACCOUNT_SID),
    authToken: blank(process.env.TWILIO_AUTH_TOKEN),
    from: blank(process.env.TWILIO_FROM_NUMBER),
    baseUrl: blank(process.env.TWILIO_API_BASE) ?? "https://api.twilio.com",
  });
  return parsed.success ? parsed.data : null;
}

export function emailConfig(): EmailConfig | null {
  const parsed = EmailEnv.safeParse({
    apiKey: blank(process.env.RESEND_API_KEY),
    from: blank(process.env.ALERT_FROM_EMAIL),
    baseUrl: blank(process.env.RESEND_API_BASE) ?? "https://api.resend.com",
  });
  return parsed.success ? parsed.data : null;
}

/** How many times a failed alert is retried before it is left alone. */
export const MAX_DELIVERY_ATTEMPTS = 4;
