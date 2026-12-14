import { z } from "zod";

import { FLAG_STATUSES } from "@/lib/types";

/** The ID of a row the screen already holds: an account, a notification, a flag, a facility or a disease. */
export const recordIdSchema = z.string().min(1).max(64);

/** Better Auth's default maximum; a longer password could never be right. */
const PASSWORD_MAX = 128;
const tooLong = `A password is at most ${PASSWORD_MAX} characters.`;

/** Nigerian mobile numbers as the alert dispatcher expects them, or blank for email. */
const phone = z
  .string()
  .trim()
  .refine((v) => v === "" || /^\+?[0-9][0-9\s-]{7,17}$/.test(v), {
    message: "Enter a phone number like +2348000000000, or leave it blank for email alerts.",
  });

const accountName = z.string().trim().min(3, "Give the account a name, e.g. “Ikara LGA Officer”.");

export const signInSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Enter the email address your account was registered with.")
    .pipe(z.email("That does not look like an email address.")),
  password: z.string().min(8, "Accounts require a password of at least 8 characters.").max(PASSWORD_MAX, tooLong),
});

export type SignInInput = z.infer<typeof signInSchema>;

/**
 * A dismissal without a reason cannot be reviewed later, so `false_alarm`
 * requires a note where the other transitions do not.
 */
export const flagTransitionSchema = z
  .object({
    flagId: recordIdSchema,
    to: z.enum(FLAG_STATUSES as [string, ...string[]]),
    note: z.string().trim().max(500, "Keep the note under 500 characters.").default(""),
  })
  .refine((v) => v.to !== "false_alarm" || v.note.length > 0, {
    path: ["note"],
    message: "Give a reason — a dismissal without one cannot be reviewed later.",
  });

export type FlagTransitionInput = z.infer<typeof flagTransitionSchema>;

/** What an officer found while investigating; it goes into the audit trail as written. */
export const findingSchema = z.object({
  flagId: recordIdSchema,
  note: z
    .string()
    .trim()
    .min(1, "Write what you found first.")
    .max(500, "Keep the finding under 500 characters."),
});

export type FindingInput = z.infer<typeof findingSchema>;

export const createAccountSchema = z.object({
  name: accountName,
  role: z.enum(["officer", "supervisor", "state", "national"]),
  state: z.string().trim().min(1, "Pick a state.").max(100),
  lga: z.string().trim().min(1, "Pick an LGA.").max(100),
  phone,
  email: z
    .string()
    .trim()
    .min(1, "An email address is required — it is the account's sign-in identity.")
    .pipe(z.email("That does not look like an email address.")),
});

export type CreateAccountInput = z.infer<typeof createAccountSchema>;

/** What an administrator can change on an account they manage. */
export const updateAccountSchema = z.object({
  accountId: z.string().min(1).max(64),
  name: accountName,
  phone,
});

export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

/** A person changing their own phone number, confirmed with their password. */
export const ownPhoneSchema = z.object({
  phone,
  password: z.string().min(1, "Enter your current password to confirm.").max(PASSWORD_MAX, tooLong),
});

export type OwnPhoneInput = z.infer<typeof ownPhoneSchema>;

/**
 * k is a multiple of a facility's usual variation, not a case count. Above
 * about 6 nothing would ever flag; at or below 0 everything would.
 */
export const alertLevelSchema = z.object({
  disease: z.string().trim().min(1, "Pick a disease.").max(100),
  k: z.coerce
    .number({ message: "Enter the alert level as a number, e.g. 2.0." })
    .gt(0, "The alert level must be greater than 0.")
    .lte(6, "An alert level above 6 would never flag anything. Enter a value up to 6."),
});

export type AlertLevelInput = z.infer<typeof alertLevelSchema>;

/**
 * A DHIS2 identifier: 11 characters, starting with a letter. Blank clears the
 * mapping, which takes the facility out of the pull rather than deleting it.
 */
const DHIS2_UID = /^[A-Za-z][A-Za-z0-9]{10}$/;

const dhis2Uid = z
  .string()
  .trim()
  .refine((v) => v === "" || DHIS2_UID.test(v), {
    message: "A DHIS2 identifier is 11 characters, starting with a letter — e.g. ImspTQPwCqd.",
  });

export const facilityMappingSchema = z.object({
  facilityId: recordIdSchema,
  orgUnit: dhis2Uid,
});

export type FacilityMappingInput = z.infer<typeof facilityMappingSchema>;

export const diseaseMappingSchema = z.object({
  diseaseId: recordIdSchema,
  dataElement: dhis2Uid,
});

export type DiseaseMappingInput = z.infer<typeof diseaseMappingSchema>;

/**
 * The facility import as the browser sends it back from the preview. The
 * server does not rebuild the plan, so each row is held to the exact shape
 * `ImportRow` has: no extra key reaches Prisma.
 */
const orgUnitId = z.string().regex(DHIS2_UID);
const label = z.string().min(1).max(230); // DHIS2's own name limit
const level = z.int().min(1).max(20);

export const levelMapSchema = z.strictObject({ state: level, lga: level, facility: level });

export const importRowSchema = z.strictObject({
  orgUnit: orgUnitId,
  name: label,
  code: z.string().min(1).max(64),
  state: label,
  lga: label,
  lgaOrgUnit: orgUnitId,
  location: z.strictObject({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullable(),
  outcome: z.enum(["new", "unchanged", "remapped", "renamed", "conflict"]),
  // Display only: planImport puts the whole register row here; unlisted keys are stripped, never read.
  existing: z
    .object({ code: z.string().max(64), name: z.string().max(230), orgUnit: z.string().max(64).nullable() })
    .optional(),
  note: z.string().max(1000).optional(),
});

export const lgaRefSchema = z.strictObject({ orgUnit: orgUnitId, state: label, lga: label });

// Nigeria has about 40,000 facilities and 774 LGAs; the bounds sit above both.
export const facilityImportSchema = z.object({
  rows: z.array(importRowSchema).max(50_000),
  lgas: z.array(lgaRefSchema).max(2_000),
});

export const changePasswordSchema = z
  .object({
    current: z.string().min(1, "Enter your current password first.").max(PASSWORD_MAX, tooLong),
    // 128 is Better Auth's default maximum; longer is refused before the current password is checked.
    next: z
      .string()
      .min(8, "The new password needs at least 8 characters.")
      .max(PASSWORD_MAX, "The new password can be at most 128 characters."),
    repeat: z.string().min(1, "Repeat the new password.").max(PASSWORD_MAX, tooLong),
  })
  .refine((v) => v.next === v.repeat, {
    path: ["repeat"],
    message: "The two new passwords don't match.",
  });

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** Flattens a Zod error into the `{ field: message }` shape the forms render. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
