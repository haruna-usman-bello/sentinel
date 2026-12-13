"use server";

import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { DEACTIVATED_CODE, auth } from "@/lib/auth";
import { ROLES, isRole } from "@/lib/roles";
import { forgetPasswordAttempt, forwardedFor, lockedMessage, startPasswordAttempt } from "@/lib/sign-in-throttle";
import { fieldErrors, signInSchema } from "@/lib/validation";

export interface SignInState {
  errors?: Record<string, string>;
  values?: { email: string; password: string };
}

const DEACTIVATED_MESSAGE =
  "This account has been deactivated. Contact your state coordinator.";

/**
 * Signs in through Better Auth and lands on the role's home screen. Returns
 * the form state instead of redirecting when the credentials are refused.
 */
async function openSession(email: string, password: string): Promise<SignInState> {
  const requestHeaders = await headers();

  // Repeated wrong passwords pause sign-in for that address before Better Auth is asked.
  const attempt = await startPasswordAttempt(email, forwardedFor(requestHeaders));
  if (attempt.locked) {
    return {
      errors: { form: lockedMessage(attempt.minutesLeft, "this email address") },
      values: { email, password: "" },
    };
  }

  // The attempt's failure row stays only when the password was wrong.
  let wrongPassword = false;
  let role: string;
  try {
    const result = await auth.api.signInEmail({
      body: { email, password },
      headers: requestHeaders,
    });
    role = result.user.role;
  } catch (error) {
    if (error instanceof APIError) {
      const deactivated = error.body?.message === DEACTIVATED_CODE;
      wrongPassword = !deactivated;
      return {
        errors: {
          form: deactivated
            ? DEACTIVATED_MESSAGE
            : "The email address or password is incorrect.",
        },
        values: { email, password: "" },
      };
    }
    throw error;
  } finally {
    if (!wrongPassword) await forgetPasswordAttempt(attempt.attemptId);
  }

  redirect(isRole(role) ? ROLES[role].home : "/");
}

export async function signInAction(
  _previous: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const values = {
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
  };

  const parsed = signInSchema.safeParse(values);
  if (!parsed.success) {
    return { errors: fieldErrors(parsed.error), values };
  }

  return openSession(parsed.data.email, parsed.data.password);
}

export async function signOutAction(): Promise<void> {
  await auth.api.signOut({ headers: await headers() });
  redirect("/sign-in");
}

/**
 * The per-tier account picker on the sign-in screen. Development only: it
 * signs in with the seed password, which no deployed database has.
 */
export async function signInAsAccountAction(formData: FormData): Promise<void> {
  if (process.env.NODE_ENV === "production") return;
  const email = signInSchema.shape.email.safeParse(formData.get("email"));
  if (!email.success) return;
  await openSession(email.data, process.env.SEED_PASSWORD ?? "password123");
}
