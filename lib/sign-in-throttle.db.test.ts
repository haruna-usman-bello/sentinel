import { generateId } from "better-auth";
import { hashPassword } from "better-auth/crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { changePasswordAction, resetAccountPasswordAction, updateOwnPhoneAction } from "@/lib/actions/accounts";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { signInAction } from "@/lib/session-actions";
import {
  LOCKOUT_MINUTES,
  MAX_FAILED_SIGN_INS,
  forwardedFor,
  recordFailedSignIn,
  signInLockout,
} from "@/lib/sign-in-throttle";
import { signedIn } from "@/lib/test/db-setup";

/** The request the server actions see; a test puts a session cookie in it to be signed in. */
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
// A successful sign-in redirects; the test sees it as this error instead of Next's.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const SEED_PASSWORD = process.env.SEED_PASSWORD ?? "password123";
const WRONG = "not-the-password";
const INCORRECT = "The email address or password is incorrect.";

/** An address no account has, unique to this run. */
const stranger = `throttle-${Date.now()}@example.org`;
const officer = "officer.zaria@example.org";
const parallel = "officer.giwa@example.org";
const succeeds = "officer.sabongari@example.org";
const deactivated = "officer.ikara@example.org";
const locked = "officer.kudan@example.org";
const phoneChanger = "supervisor.giwa@example.org";
const passwordChanger = "supervisor.sabongari@example.org";
const longPassword = "state.borno@example.org";
/** A Kaduna officer made here, so resetting its password leaves the seeded accounts alone. */
const resetOfficer = `officer.reset-${Date.now()}@example.org`;
/** A Kaduna officer made here, so changing its own password leaves the seeded accounts alone. */
const changeOfficer = `officer.change-${Date.now()}@example.org`;

afterAll(async () => {
  await prisma.activityLog.deleteMany({
    where: {
      action: "Sign-in failed",
      actorName: { in: [stranger, officer, parallel, succeeds, deactivated, locked, phoneChanger, passwordChanger, longPassword, resetOfficer, changeOfficer] },
    },
  });
  await prisma.activityLog.deleteMany({ where: { action: "Password reset issued", detail: { startsWith: "Kaduna Reset Officer" } } });
  await prisma.activityLog.deleteMany({ where: { actorName: "Kaduna Change Officer" } });
  await prisma.user.deleteMany({ where: { email: { in: [resetOfficer, changeOfficer] } } });
});

beforeEach(() => {
  request.headers = new Headers({ "x-forwarded-for": "203.0.113.9" });
  signedIn.user = null;
});

function signInForm(email: string, password: string) {
  const form = new FormData();
  form.set("email", email);
  form.set("password", password);
  return form;
}

/** The form state, or the redirect a successful sign-in ends in. */
async function signIn(email: string, password: string) {
  try {
    return await signInAction({}, signInForm(email, password));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("redirect:")) return { redirectedTo: error.message.slice(9) };
    throw error;
  }
}

const failures = (email: string) =>
  prisma.activityLog.count({ where: { action: "Sign-in failed", actorName: email } });

/** Opens a real Better Auth session for the account and signs the test's request in with it. */
async function signInAs(email: string) {
  const { headers } = await auth.api.signInEmail({ body: { email, password: SEED_PASSWORD }, returnHeaders: true });
  const cookie = headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  request.headers = new Headers({ cookie, "x-forwarded-for": "203.0.113.9" });
  const u = await prisma.user.findUniqueOrThrow({ where: { email } });
  signedIn.user = {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    state: u.stateName ?? undefined,
    lga: u.lgaName ?? undefined,
    phone: u.phone ?? undefined,
  };
}

describe("sign-in throttle", () => {
  it(`allows ${MAX_FAILED_SIGN_INS - 1} wrong passwords, then pauses the address`, async () => {
    for (let i = 0; i < MAX_FAILED_SIGN_INS - 1; i++) await recordFailedSignIn(stranger, "203.0.113.7");
    expect(await signInLockout(stranger)).toEqual({ locked: false });

    await recordFailedSignIn(stranger, "203.0.113.7");
    expect(await signInLockout(stranger)).toEqual({ locked: true, minutesLeft: LOCKOUT_MINUTES });
  });

  it("counts the address however it was typed", async () => {
    expect((await signInLockout(stranger.toUpperCase())).locked).toBe(true);
  });

  it("lifts the pause once the failures are older than the window", async () => {
    const later = new Date(Date.now() + (LOCKOUT_MINUTES + 1) * 60_000);
    expect(await signInLockout(stranger, later)).toEqual({ locked: false });
  });

  it("records a failure against the account, so its state coordinator sees it", async () => {
    await recordFailedSignIn(officer, null);
    const entry = await prisma.activityLog.findFirst({
      where: { action: "Sign-in failed", actorName: officer },
      include: { actor: { select: { email: true } } },
    });
    expect(entry?.actor?.email).toBe(officer);
    expect(entry?.stateName).toBe("Kaduna");
    expect(entry?.detail).toBe("Wrong email or password");
  });
});

describe("sign-in form lockout", () => {
  it("lets at most five of six parallel wrong passwords through, then refuses the right one", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => signIn(parallel, WRONG)));
    const reachedPasswordCheck = results.filter((r) => "errors" in r && r.errors?.form === INCORRECT).length;
    expect(reachedPasswordCheck).toBeLessThanOrEqual(MAX_FAILED_SIGN_INS);
    expect(await failures(parallel)).toBe(MAX_FAILED_SIGN_INS);

    const after = await signIn(parallel, SEED_PASSWORD);
    expect("errors" in after && after.errors?.form).toMatch(/^Too many wrong passwords for this email address/);
  });

  it("leaves no failure row behind when the password is right", async () => {
    const result = await signIn(succeeds, SEED_PASSWORD);
    expect(result).toEqual({ redirectedTo: "/worklist" });
    expect(await failures(succeeds)).toBe(0);
  });

  it("leaves no failure row for a deactivated account, whatever the password", async () => {
    await prisma.user.update({ where: { email: deactivated }, data: { active: false } });
    try {
      for (const password of [SEED_PASSWORD, WRONG]) {
        const result = await signIn(deactivated, password);
        // Right password: told it is deactivated. Wrong password: the ordinary refusal, which is counted.
        if (password === SEED_PASSWORD) expect("errors" in result && result.errors?.form).toMatch(/deactivated/i);
      }
      expect(await failures(deactivated)).toBe(1);
      await prisma.activityLog.deleteMany({ where: { action: "Sign-in failed", actorName: deactivated } });
      const result = await signIn(deactivated, SEED_PASSWORD);
      expect("errors" in result && result.errors?.form).toMatch(/deactivated/i);
      expect(await failures(deactivated)).toBe(0);
    } finally {
      await prisma.user.update({ where: { email: deactivated }, data: { active: true } });
    }
  });

  it("writes nothing when an attempt is refused, so the lock is not extended", async () => {
    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) await signIn(locked, WRONG);
    expect(await failures(locked)).toBe(MAX_FAILED_SIGN_INS);
    for (const password of [WRONG, SEED_PASSWORD]) {
      const refused = await signIn(locked, password);
      expect("errors" in refused && refused.errors?.form).toMatch(/^Too many wrong passwords/);
    }
    expect(await failures(locked)).toBe(MAX_FAILED_SIGN_INS);
  });
});

describe("an administrator's password reset", () => {
  it("lifts the lock, and failures after the reset lock the address again", async () => {
    const id = generateId();
    await prisma.user.create({
      data: {
        id,
        name: "Kaduna Reset Officer",
        email: resetOfficer,
        emailVerified: true,
        role: "officer",
        stateName: "Kaduna",
        lgaName: "Zaria",
        accounts: { create: { providerId: "credential", accountId: id, password: await hashPassword(SEED_PASSWORD) } },
      },
    });
    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) await signIn(resetOfficer, WRONG);
    expect((await signInLockout(resetOfficer)).locked).toBe(true);

    await signInAs("state.kaduna@example.org");
    const reset = await resetAccountPasswordAction(id);
    expect(reset.ok).toBe(true);
    signedIn.user = null;
    request.headers = new Headers({ "x-forwarded-for": "203.0.113.9" });

    expect(await signInLockout(resetOfficer)).toEqual({ locked: false });
    expect(await signIn(resetOfficer, reset.temporaryPassword!)).toEqual({ redirectedTo: "/worklist" });

    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) await signIn(resetOfficer, WRONG);
    const relocked = await signIn(resetOfficer, reset.temporaryPassword!);
    expect("errors" in relocked && relocked.errors?.form).toMatch(/^Too many wrong passwords/);
  });
});

describe("a self-service password change", () => {
  it("moves the credential's updatedAt, so earlier failures stop counting", async () => {
    const id = generateId();
    await prisma.user.create({
      data: {
        id,
        name: "Kaduna Change Officer",
        email: changeOfficer,
        emailVerified: true,
        role: "officer",
        stateName: "Kaduna",
        lgaName: "Zaria",
        accounts: { create: { providerId: "credential", accountId: id, password: await hashPassword(SEED_PASSWORD) } },
      },
    });
    const updatedAt = () => prisma.account.findFirstOrThrow({ where: { userId: id, providerId: "credential" } }).then((a) => a.updatedAt);
    const before = await updatedAt();

    // One short of the lock; the next failure would lock if these still counted.
    for (let i = 0; i < MAX_FAILED_SIGN_INS - 1; i++) await recordFailedSignIn(changeOfficer, null);
    await signInAs(changeOfficer);
    const changed = await changePasswordAction({ current: SEED_PASSWORD, next: "a-new-password-1", repeat: "a-new-password-1" });
    expect(changed.ok).toBe(true);
    expect((await updatedAt()).getTime()).toBeGreaterThan(before.getTime());

    await recordFailedSignIn(changeOfficer, null);
    expect(await signInLockout(changeOfficer)).toEqual({ locked: false });
  });
});

describe("current-password checks share the lockout", () => {
  it("pauses the phone change after five wrong current passwords, even for the right one", async () => {
    await signInAs(phoneChanger);
    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) {
      const wrong = await updateOwnPhoneAction({ phone: "", password: WRONG });
      expect(wrong.ok).toBe(false);
    }
    expect(await failures(phoneChanger)).toBe(MAX_FAILED_SIGN_INS);

    const right = await updateOwnPhoneAction({ phone: "", password: SEED_PASSWORD });
    expect(right).toMatchObject({ ok: false, error: expect.stringMatching(/^Too many wrong passwords/) });
    expect((await prisma.user.findUniqueOrThrow({ where: { email: phoneChanger } })).phone).not.toBeNull();
  });

  it("counts wrong current passwords in the password change against sign-in too", async () => {
    await signInAs(passwordChanger);
    const change = (current: string) => changePasswordAction({ current, next: "a-new-password-1", repeat: "a-new-password-1" });
    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) expect((await change(WRONG)).ok).toBe(false);

    expect(await change(SEED_PASSWORD)).toMatchObject({ ok: false, error: expect.stringMatching(/^Too many wrong passwords/) });
    const signIn6 = await signIn(passwordChanger, SEED_PASSWORD);
    expect("errors" in signIn6 && signIn6.errors?.form).toMatch(/^Too many wrong passwords/);
  });
});

describe("password change input", () => {
  it("refuses a new password over 128 characters before the current one is checked", async () => {
    await signInAs(longPassword);
    const tooLong = "x".repeat(129);
    const result = await changePasswordAction({ current: SEED_PASSWORD, next: tooLong, repeat: tooLong });
    expect(result).toMatchObject({ ok: false, fieldErrors: { next: "The new password can be at most 128 characters." } });
    expect(await failures(longPassword)).toBe(0);
  });
});

describe("forwardedFor", () => {
  it("logs the first forwarded address only when it is an IP", () => {
    expect(forwardedFor(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("203.0.113.9");
    expect(forwardedFor(new Headers({ "x-forwarded-for": "2001:db8::1" }))).toBe("2001:db8::1");
    expect(forwardedFor(new Headers({ "x-forwarded-for": "<script>, 203.0.113.9" }))).toBeNull();
    expect(forwardedFor(new Headers())).toBeNull();
  });
});
