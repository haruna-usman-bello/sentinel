"use server";

import { APIError } from "better-auth/api";
import { generateRandomString, hashPassword } from "better-auth/crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { formatStamp } from "@/lib/domain";
import { prisma } from "@/lib/prisma";
import { accountScope } from "@/lib/queries/accounts";
import { alertRouteFor } from "@/lib/queries/notifications";
import { viewer } from "@/lib/queries/shared";
import { currentSession } from "@/lib/session";
import { forgetPasswordAttempt, forwardedFor, lockedMessage, startPasswordAttempt } from "@/lib/sign-in-throttle";
import type { Role } from "@/lib/types";
import {
  changePasswordSchema,
  createAccountSchema,
  fieldErrors,
  ownPhoneSchema,
  recordIdSchema,
  updateAccountSchema,
} from "@/lib/validation";

import { CHECK_THE_FORM, SESSION_EXPIRED, type ActionResult } from "./shared";

/** One-time credential handed to the administrator to pass on; it is never stored in clear. */
const temporaryPassword = () =>
  generateRandomString(12, "a-z", "A-Z", "0-9");

/**
 * Account administration. The administrator manages every account; a state
 * coordinator manages the officers and supervisors posted in their state.
 * Every change is written to the activity log under the actor's name.
 */

async function administered(id: string) {
  const { scope, role } = await viewer();
  const where = accountScope(scope, role.key);
  if (!where) return null;
  return prisma.user.findFirst({
    where: { ...where, id },
    select: { id: true, name: true, email: true, role: true, stateName: true, lgaName: true, phone: true, active: true, deactivationNote: true },
  });
}

function log(actorId: string, actorName: string, stateName: string | null, action: string, detail: string) {
  return prisma.activityLog.create({
    data: { actorId, actorName, stateName, kind: "account", action, detail },
  });
}

export async function createAccountAction(input: unknown): Promise<ActionResult & { temporaryPassword?: string }> {
  if (!(await currentSession())) return SESSION_EXPIRED;
  const { user, role, scope } = await viewer();

  const parsed = createAccountSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Check the form.", fieldErrors: fieldErrors(parsed.error) };
  }
  const data = parsed.data;
  const newRole = data.role as Role;

  // A state coordinator provisions only LGA roles, only within their own state.
  if (role.key === "state") {
    if (newRole !== "officer" && newRole !== "supervisor") {
      return { ok: false, error: "A state coordinator can create officer and supervisor accounts only." };
    }
    if (data.state !== scope.state) {
      return { ok: false, error: `You can only create accounts posted in ${scope.state} State.` };
    }
  } else if (role.key !== "sysadmin") {
    return { ok: false, error: "Your role does not manage accounts." };
  }

  const stateName = newRole === "national" ? null : data.state;
  const lgaName = newRole === "officer" || newRole === "supervisor" ? data.lga : null;

  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);

  try {
    const created = await prisma.$transaction(async (tx) => {
      const account = await tx.user.create({
        data: {
          name: data.name,
          email: data.email.toLowerCase(),
          emailVerified: true,
          role: newRole,
          stateName,
          lgaName,
          phone: data.phone || null,
          accounts: { create: { providerId: "credential", accountId: "", password: passwordHash } },
        },
      });
      // Better Auth recognises a credential account by accountId === user id.
      await tx.account.updateMany({ where: { userId: account.id }, data: { accountId: account.id } });
      await tx.activityLog.create({
        data: {
          actorId: user.id,
          actorName: user.name,
          stateName: stateName ?? scope.state ?? null,
          kind: "account",
          action: "Account created",
          detail: `${account.name} (${account.email})`,
        },
      });
      return account;
    });

    revalidatePath("/", "layout");
    return {
      ok: true,
      message: `Account created for ${created.name}.`,
      description: "Share the temporary password securely; they should change it at first sign-in.",
      temporaryPassword: password,
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return {
        ok: false,
        error: "Check the form.",
        fieldErrors: { email: "An account with that email address already exists." },
      };
    }
    throw error;
  }
}

/** Where someone's alerts will now go, as a sentence after a save. */
function alertsLine(route: string, whose: string): string {
  if (route.startsWith("By ")) return `${whose} alerts will go ${route.charAt(0).toLowerCase()}${route.slice(1)}.`;
  if (route.startsWith("Not sent yet")) return "No alert channel is set up yet, so alerts are not sent.";
  return route;
}

/**
 * An administrator correcting an account they manage: its name, its phone
 * number, or both. The activity log and every past decision keep the name
 * as it was at the time, so a rename never rewrites history.
 */
export async function updateAccountAction(input: unknown): Promise<ActionResult> {
  if (!(await currentSession())) return SESSION_EXPIRED;
  const { user, scope } = await viewer();

  const parsed = updateAccountSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Check the form.", fieldErrors: fieldErrors(parsed.error) };
  }
  const target = await administered(parsed.data.accountId);
  if (!target) return { ok: false, error: "That account is not yours to manage." };

  const { name, phone } = parsed.data;
  const renamed = name !== target.name;
  const rephoned = phone !== (target.phone ?? "");
  if (!renamed && !rephoned) return { ok: true, message: "No changes to save." };

  await prisma.$transaction([
    prisma.user.update({
      where: { id: target.id },
      data: { ...(renamed ? { name } : {}), ...(rephoned ? { phone: phone || null } : {}) },
    }),
    ...(renamed
      ? [log(user.id, user.name, scope.state ?? null, "Account renamed", `${target.name} is now ${name}`)]
      : []),
    ...(rephoned
      ? [
          log(
            user.id,
            user.name,
            scope.state ?? null,
            "Account updated",
            phone ? `${name}: phone number now ${phone}` : `${name}: phone number removed`,
          ),
        ]
      : []),
  ]);
  revalidatePath("/", "layout");
  // Say where alerts will actually go, which depends on what this system has set up.
  const route = alertRouteFor({ phone: phone || null, email: target.email });
  return {
    ok: true,
    message: renamed ? `Saved. ${target.name} is now ${name}.` : "Saved.",
    description: rephoned ? alertsLine(route, `${name}'s`) : undefined,
  };
}

/**
 * The signed-in person changing their own phone number, which is where their
 * alerts go once SMS is set up. They confirm it with their password, and the
 * change is logged so their coordinator sees it.
 */
export async function updateOwnPhoneAction(input: unknown): Promise<ActionResult> {
  if (!(await currentSession())) return SESSION_EXPIRED;
  const { user, scope } = await viewer();

  const parsed = ownPhoneSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Check the form.", fieldErrors: fieldErrors(parsed.error) };
  }
  // The current-password check shares the sign-in lockout, so a stolen session cannot guess the password.
  const requestHeaders = await headers();
  const attempt = await startPasswordAttempt(user.email, forwardedFor(requestHeaders));
  if (attempt.locked) return { ok: false, error: lockedMessage(attempt.minutesLeft, "this account") };
  let wrongPassword = false;
  try {
    await auth.api.verifyPassword({ body: { password: parsed.data.password }, headers: requestHeaders });
  } catch (error) {
    if (error instanceof APIError) {
      wrongPassword = true;
      return { ok: false, error: "Check the form.", fieldErrors: { password: "That is not your current password." } };
    }
    throw error;
  } finally {
    if (!wrongPassword) await forgetPasswordAttempt(attempt.attemptId);
  }

  const phone = parsed.data.phone;
  if (phone === (user.phone ?? "")) return { ok: true, message: "No changes to save." };

  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { phone: phone || null } }),
    log(
      user.id,
      user.name,
      scope.state ?? null,
      "Phone number changed",
      phone ? `${user.name} set their own phone number to ${phone}` : `${user.name} removed their own phone number`,
    ),
  ]);
  revalidatePath("/", "layout");
  const route = alertRouteFor({ phone: phone || null, email: user.email });
  return { ok: true, message: "Phone number saved.", description: alertsLine(route, "Your") };
}

/**
 * Ends every other session on the signed-in account, for a shared computer
 * left signed in or a lost phone. This session stays open.
 */
export async function signOutOtherSessionsAction(): Promise<ActionResult> {
  const session = await currentSession();
  if (!session) return SESSION_EXPIRED;
  const { user, scope } = await viewer();

  const others = await prisma.session.count({
    where: { userId: user.id, id: { not: session.sessionId }, expiresAt: { gt: new Date() } },
  });
  if (!others) return { ok: true, message: "No other device is signed in." };

  await auth.api.revokeOtherSessions({ headers: await headers() });
  await prisma.activityLog.create({
    data: {
      actorId: user.id,
      actorName: user.name,
      stateName: scope.state ?? null,
      kind: "auth",
      action: "Signed out other devices",
      detail: `${others} other ${others === 1 ? "session" : "sessions"} ended`,
    },
  });
  revalidatePath("/account");
  return { ok: true, message: `Signed out ${others} other ${others === 1 ? "device" : "devices"}.` };
}

/**
 * Deactivation keeps the account and its history; it only stops sign-in,
 * and ends any session the account has open right now.
 */
export async function toggleAccountAction(accountId: string): Promise<ActionResult> {
  if (!(await currentSession())) return SESSION_EXPIRED;
  const id = recordIdSchema.safeParse(accountId);
  if (!id.success) return CHECK_THE_FORM;
  const { user, scope } = await viewer();

  const target = await administered(id.data);
  if (!target) return { ok: false, error: "That account is not yours to manage." };
  if (target.id === user.id) return { ok: false, error: "You cannot deactivate your own account." };

  const active = !target.active;
  await prisma.$transaction([
    prisma.user.update({
      where: { id: target.id },
      data: {
        active,
        deactivationNote: active ? null : `Deactivated ${formatStamp().slice(0, 10)} by ${user.name}`,
      },
    }),
    ...(active ? [] : [prisma.session.deleteMany({ where: { userId: target.id } })]),
    log(user.id, user.name, scope.state ?? null, active ? "Account reactivated" : "Account deactivated", target.name),
  ]);
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: active
      ? `${target.name} can sign in again.`
      : `${target.name} can no longer sign in. Their history stays in the audit trail.`,
  };
}

/** Replaces the password with a temporary one and signs the account out everywhere. */
export async function resetAccountPasswordAction(
  accountId: string,
): Promise<ActionResult & { temporaryPassword?: string }> {
  if (!(await currentSession())) return SESSION_EXPIRED;
  const id = recordIdSchema.safeParse(accountId);
  if (!id.success) return CHECK_THE_FORM;
  const { user, scope } = await viewer();

  const target = await administered(id.data);
  if (!target) return { ok: false, error: "That account is not yours to manage." };

  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  await prisma.$transaction([
    prisma.account.deleteMany({ where: { userId: target.id, providerId: "credential" } }),
    prisma.account.create({
      data: { userId: target.id, providerId: "credential", accountId: target.id, password: passwordHash },
    }),
    prisma.session.deleteMany({ where: { userId: target.id } }),
    log(user.id, user.name, scope.state ?? null, "Password reset issued", `${target.name} — temporary password issued by ${user.name}`),
  ]);
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: `Password reset for ${target.name}.`,
    description: "Every session on that account has been signed out.",
    temporaryPassword: password,
  };
}

/** The signed-in person changing their own password; every other session is signed out. */
export async function changePasswordAction(input: unknown): Promise<ActionResult> {
  if (!(await currentSession())) return SESSION_EXPIRED;
  const { user, scope } = await viewer();

  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Check the form.", fieldErrors: fieldErrors(parsed.error) };
  }

  // Shares the sign-in lockout, as the phone change does.
  const requestHeaders = await headers();
  const attempt = await startPasswordAttempt(user.email, forwardedFor(requestHeaders));
  if (attempt.locked) return { ok: false, error: lockedMessage(attempt.minutesLeft, "this account") };
  let wrongPassword = false;
  try {
    await auth.api.changePassword({
      body: {
        currentPassword: parsed.data.current,
        newPassword: parsed.data.next,
        revokeOtherSessions: true,
      },
      headers: requestHeaders,
    });
  } catch (error) {
    if (error instanceof APIError) {
      // Only a wrong current password counts towards the lockout; any other refusal is not a guess.
      wrongPassword = error.body?.code === "INVALID_PASSWORD";
      if (!wrongPassword) return { ok: false, error: "Your password was not changed. Sign in again and try once more." };
      return {
        ok: false,
        error: "Check the form.",
        fieldErrors: { current: "That is not your current password." },
      };
    }
    throw error;
  } finally {
    if (!wrongPassword) await forgetPasswordAttempt(attempt.attemptId);
  }

  await prisma.activityLog.create({
    data: {
      actorId: user.id,
      actorName: user.name,
      stateName: scope.state ?? null,
      kind: "auth",
      action: "Password changed",
      detail: "All other sessions on this account were signed out",
    },
  });
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: "Password changed.",
    description: "Every other session on your account has been signed out.",
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}
