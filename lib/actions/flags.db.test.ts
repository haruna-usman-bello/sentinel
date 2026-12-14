import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { addFindingAction, transitionFlagAction } from "@/lib/actions/flags";
import { prisma } from "@/lib/prisma";
import { signedIn } from "@/lib/test/db-setup";
import type { SessionUser } from "@/lib/types";

async function userByEmail(email: string): Promise<SessionUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { email } });
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    state: u.stateName ?? undefined,
    lga: u.lgaName ?? undefined,
    phone: u.phone ?? undefined,
  };
}

async function flagAt(code: string, period: string) {
  return prisma.flag.findFirstOrThrow({ where: { facility: { code }, period } });
}

/** Puts a flag back the way the seed left it, so the tests can run again. */
async function restore(flagId: string, status: "pending" | "investigating") {
  await prisma.$transaction([
    prisma.flag.update({ where: { id: flagId }, data: { status } }),
    prisma.flagLog.deleteMany({ where: { flagId, at: { gt: new Date(Date.now() - 60_000) } } }),
    prisma.activityLog.deleteMany({ where: { kind: "flag", at: { gt: new Date(Date.now() - 60_000) } } }),
    prisma.notification.deleteMany({ where: { at: { gt: new Date(Date.now() - 60_000) } } }),
  ]);
}

describe("transitionFlagAction", () => {
  beforeEach(() => {
    signedIn.user = null;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("refuses without a session", async () => {
    const flag = await flagAt("F09", "2026-08");
    const result = await transitionFlagAction({ flagId: flag.id, to: "investigating", note: "" });
    expect(result.ok).toBe(false);
    expect((await flagAt("F09", "2026-08")).status).toBe("pending");
  });

  it("does not let an officer see, let alone act on, a flag outside their LGA", async () => {
    signedIn.user = await userByEmail("officer.zaria@example.org");
    const giwa = await flagAt("F08", "2026-08"); // Giwa LGA
    const result = await transitionFlagAction({ flagId: giwa.id, to: "investigating", note: "" });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/not visible/) });
    expect((await flagAt("F08", "2026-08")).status).toBe("pending");
  });

  it("denies an officer a confirmation with an explanation, leaving the flag unchanged", async () => {
    signedIn.user = await userByEmail("officer.kudan@example.org");
    const kudan = await flagAt("F09", "2026-08");
    const result = await transitionFlagAction({ flagId: kudan.id, to: "confirmed", note: "" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.denial?.title).toMatch(/permission/);
      expect(result.denial?.body).toMatch(/supervisor's decision/);
    }
    expect((await flagAt("F09", "2026-08")).status).toBe("pending");
    expect(await prisma.flagLog.count({ where: { flagId: kudan.id } })).toBe(0);
  });

  it("rejects a dismissal without a reason before touching the database", async () => {
    signedIn.user = await userByEmail("supervisor.kudan@example.org");
    const kudan = await flagAt("F09", "2026-08");
    const result = await transitionFlagAction({ flagId: kudan.id, to: "false_alarm", note: "  " });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors?.note).toMatch(/reason/);
    expect((await flagAt("F09", "2026-08")).status).toBe("pending");
  });

  it("refuses a flag ID longer than 64 characters, changing nothing", async () => {
    signedIn.user = await userByEmail("supervisor.kudan@example.org");
    const logs = await prisma.flagLog.count();
    const result = await transitionFlagAction({ flagId: "a".repeat(65), to: "investigating", note: "" });
    expect(result).toMatchObject({ ok: false, error: "Check the form." });
    expect((await flagAt("F09", "2026-08")).status).toBe("pending");
    expect(await prisma.flagLog.count()).toBe(logs);
  });

  it("records an officer's investigation in the audit trail and activity log, without broadcasting", async () => {
    signedIn.user = await userByEmail("officer.kudan@example.org");
    const kudan = await flagAt("F09", "2026-08");
    const before = await prisma.notification.count();
    try {
      const result = await transitionFlagAction({ flagId: kudan.id, to: "investigating", note: "" });
      expect(result.ok).toBe(true);
      expect((await flagAt("F09", "2026-08")).status).toBe("investigating");
      expect(await prisma.flagLog.count({ where: { flagId: kudan.id } })).toBe(1);
      const log = await prisma.flagLog.findFirst({ where: { flagId: kudan.id }, orderBy: { at: "desc" } });
      expect(log).toMatchObject({ actorName: "Kudan LGA Officer", fromStatus: "pending", toStatus: "investigating" });
      const activity = await prisma.activityLog.findFirst({ where: { kind: "flag" }, orderBy: { at: "desc" } });
      expect(activity?.detail).toMatch(/Hunkuyi PHC \/ Cholera 2026-08 → investigating/);
      expect(await prisma.notification.count()).toBe(before);
    } finally {
      await restore(kudan.id, "pending");
    }
  });

  it("escalates a supervisor's confirmation to the state and national coordinators, not to themselves", async () => {
    signedIn.user = await userByEmail("supervisor.kudan@example.org");
    const kudan = await flagAt("F09", "2026-08");
    try {
      const result = await transitionFlagAction({ flagId: kudan.id, to: "confirmed", note: "Lab confirmed." });
      expect(result).toMatchObject({ ok: true, description: expect.stringMatching(/escalated/) });
      const sent = await prisma.notification.findMany({
        where: { message: { contains: "Hunkuyi PHC" }, at: { gt: new Date(Date.now() - 60_000) } },
        select: { recipientName: true, scopeState: true, scopeLga: true, message: true },
      });
      expect(sent.map((n) => n.recipientName).sort()).toEqual([
        "Kaduna State Coordinator",
        "NCDC National Coordinator",
      ]);
      expect(sent.find((n) => n.recipientName === "NCDC National Coordinator")?.scopeState).toBeNull();
      expect(sent[0].message).toMatch(/Kudan LGA Supervisor confirmed an outbreak\. Note: Lab confirmed\./);
    } finally {
      await restore(kudan.id, "pending");
    }
  });

  it("refuses a decision on a flag someone else moved on a moment ago, writing no log rows", async () => {
    signedIn.user = await userByEmail("officer.kudan@example.org");
    const kudan = await flagAt("F09", "2026-08");
    // What the officer's page read before a colleague opened the investigation.
    const stale = await prisma.flag.findFirstOrThrow({
      where: { id: kudan.id },
      include: {
        facility: { select: { name: true, lgaName: true, stateName: true } },
        disease: { select: { name: true } },
      },
    });
    await prisma.flag.update({ where: { id: kudan.id }, data: { status: "investigating" } });
    const spy = vi.spyOn(prisma.flag, "findFirst").mockResolvedValueOnce({ ...stale, status: "pending" });
    const logs = await prisma.flagLog.count();
    const activity = await prisma.activityLog.count();
    try {
      const result = await transitionFlagAction({ flagId: kudan.id, to: "investigating", note: "" });
      expect(result).toEqual({
        ok: false,
        error: "Someone else decided this flag a moment ago. Reload to see their decision.",
      });
      expect((await flagAt("F09", "2026-08")).status).toBe("investigating");
      expect(await prisma.flagLog.count()).toBe(logs);
      expect(await prisma.activityLog.count()).toBe(activity);
    } finally {
      spy.mockRestore();
      await restore(kudan.id, "pending");
    }
  });
});

describe("addFindingAction", () => {
  beforeEach(() => {
    signedIn.user = null;
  });

  it("records an officer's finding on a flag under investigation, leaving its status alone", async () => {
    signedIn.user = await userByEmail("officer.zaria@example.org");
    const tudunWada = await flagAt("F05", "2026-07"); // under investigation in the seed
    try {
      const result = await addFindingAction({ flagId: tudunWada.id, note: "  Line list matches the register.  " });
      expect(result.ok).toBe(true);
      expect((await flagAt("F05", "2026-07")).status).toBe("investigating");
      const log = await prisma.flagLog.findFirst({ where: { flagId: tudunWada.id }, orderBy: { at: "desc" } });
      expect(log).toMatchObject({
        actorName: "Zaria LGA Officer",
        fromStatus: "investigating",
        toStatus: "investigating",
        note: "Line list matches the register.",
      });
      const activity = await prisma.activityLog.findFirst({ where: { kind: "flag" }, orderBy: { at: "desc" } });
      expect(activity).toMatchObject({ action: "Finding added", detail: "Tudun Wada Clinic / Cholera 2026-07" });
    } finally {
      await restore(tudunWada.id, "investigating");
    }
  });

  it("refuses a finding on a flag nobody has opened yet", async () => {
    signedIn.user = await userByEmail("officer.zaria@example.org");
    const wusasa = await flagAt("F10", "2026-08"); // pending
    const result = await addFindingAction({ flagId: wusasa.id, note: "Called the facility." });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/under investigation/) });
    expect(await prisma.flagLog.count({ where: { flagId: wusasa.id } })).toBe(0);
  });

  it("refuses a finding from outside the officer's LGA, and from any other role", async () => {
    const tudunWada = await flagAt("F05", "2026-07"); // Zaria LGA
    signedIn.user = await userByEmail("officer.giwa@example.org");
    expect(await addFindingAction({ flagId: tudunWada.id, note: "Visited." })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/not visible/),
    });
    signedIn.user = await userByEmail("supervisor.zaria@example.org");
    expect(await addFindingAction({ flagId: tudunWada.id, note: "Visited." })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/surveillance officer/),
    });
  });

  it("rejects an empty finding before touching the database", async () => {
    signedIn.user = await userByEmail("officer.zaria@example.org");
    const tudunWada = await flagAt("F05", "2026-07");
    const before = await prisma.flagLog.count({ where: { flagId: tudunWada.id } });
    const result = await addFindingAction({ flagId: tudunWada.id, note: "   " });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors?.note).toMatch(/Write what you found/);
    expect(await prisma.flagLog.count({ where: { flagId: tudunWada.id } })).toBe(before);
  });
});
