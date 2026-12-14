import "server-only";

import { isIP } from "node:net";

import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/** Wrong passwords allowed for one email address within the window before it is locked. */
export const MAX_FAILED_SIGN_INS = 5;
/** How far back failures count, and so how long a lock lasts at most. */
export const LOCKOUT_MINUTES = 15;

const FAILED = "Sign-in failed";

/**
 * Whether sign-in is paused for an email address, and for how long.
 *
 * Better Auth's own rate limit only covers requests to its HTTP routes, which
 * Sentinel does not mount: every auth call is a server-side `auth.api` call,
 * so that limit never applies here. Failures are counted per email address, whether or not an account
 * has it, so the lock says nothing about which addresses exist. They are
 * counted from the activity log, where every failure is recorded anyway, and
 * only since the account's password was last reset or changed, so an
 * administrator's reset lifts the lock.
 */
export async function signInLockout(
  email: string,
  now: Date = new Date(),
  db: Prisma.TransactionClient = prisma,
): Promise<{ locked: false } | { locked: true; minutesLeft: number }> {
  const address = email.toLowerCase();
  const windowStart = new Date(now.getTime() - LOCKOUT_MINUTES * 60_000);
  // A password reset or change moves the credential's updatedAt, so failures before it no longer count.
  const credential = await db.account.findFirst({
    where: { providerId: "credential", user: { email: { equals: address, mode: "insensitive" } } },
    select: { updatedAt: true },
    orderBy: { updatedAt: "desc" },
  });
  const since = credential && credential.updatedAt > windowStart ? credential.updatedAt : windowStart;
  const failures = await db.activityLog.findMany({
    where: { kind: "auth", action: FAILED, actorName: address, at: { gte: since } },
    select: { at: true },
    orderBy: { at: "desc" },
    take: MAX_FAILED_SIGN_INS,
  });
  if (failures.length < MAX_FAILED_SIGN_INS) return { locked: false };
  // The lock lifts once the oldest of the last few failures leaves the window.
  const oldest = failures[failures.length - 1].at;
  const liftsAt = oldest.getTime() + LOCKOUT_MINUTES * 60_000;
  return { locked: true, minutesLeft: Math.max(1, Math.ceil((liftsAt - now.getTime()) / 60_000)) };
}

/**
 * Records a refused sign-in. It goes against the account when the address
 * belongs to one, so the state coordinator sees it in their activity log.
 */
export async function recordFailedSignIn(
  email: string,
  ipAddress: string | null,
  db: Prisma.TransactionClient = prisma,
): Promise<string> {
  const address = email.toLowerCase();
  const account = await db.user.findFirst({
    where: { email: { equals: address, mode: "insensitive" } },
    select: { id: true, stateName: true },
  });
  const row = await db.activityLog.create({
    data: {
      actorId: account?.id ?? null,
      actorName: address,
      stateName: account?.stateName ?? null,
      kind: "auth",
      action: FAILED,
      detail: `Wrong email or password${ipAddress ? ` from ${ipAddress}` : ""}`,
    },
    select: { id: true },
  });
  return row.id;
}

/**
 * Starts a password check for an address: refused while it is locked,
 * otherwise its "Sign-in failed" row is written now, before the password is
 * checked, so parallel attempts count against each other at once. A lock on
 * the address makes the count and the write one step per address, so a burst
 * can never slip more than the limit through. A refused attempt writes
 * nothing, so it never extends a lock. The caller forgets the row unless the
 * password turns out wrong.
 */
export async function startPasswordAttempt(
  email: string,
  ipAddress: string | null,
): Promise<{ locked: true; minutesLeft: number } | { locked: false; attemptId: string }> {
  const address = email.toLowerCase();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sign-in:${address}`}))`;
    const lockout = await signInLockout(address, new Date(), tx);
    if (lockout.locked) return lockout;
    return { locked: false, attemptId: await recordFailedSignIn(address, ipAddress, tx) };
  });
}

/** Drops an attempt's row once the password proved right, or was never the reason it failed. */
export async function forgetPasswordAttempt(attemptId: string): Promise<void> {
  await prisma.activityLog.deleteMany({ where: { id: attemptId } });
}

/** The first address in X-Forwarded-For, for the failure's log line; anything not an IP is left out. */
export function forwardedFor(requestHeaders: Headers): string | null {
  const first = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  return isIP(first) ? first : null;
}

/** What a locked person is told, whichever form they were on. */
export function lockedMessage(minutesLeft: number, of: string): string {
  return `Too many wrong passwords for ${of}. Try again in ${minutesLeft} minute${minutesLeft === 1 ? "" : "s"}, or ask your state coordinator to reset your password.`;
}
