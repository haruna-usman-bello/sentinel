import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { markNotificationReadAction } from "@/lib/actions/notifications";
import { prisma } from "@/lib/prisma";
import { signedIn } from "@/lib/test/db-setup";

describe("marking a notification read", () => {
  let recipientId: string;

  beforeAll(async () => {
    const unread = await prisma.notification.findFirstOrThrow({
      where: { read: false, recipientId: { not: null } },
      select: { recipient: true },
    });
    const u = unread.recipient!;
    recipientId = u.id;
    signedIn.user = {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      state: u.stateName ?? undefined,
      lga: u.lgaName ?? undefined,
    };
  });
  afterAll(async () => {
    signedIn.user = null;
    await prisma.$disconnect();
  });

  it("refuses an ID that is not a short string, marking nothing read", async () => {
    const unread = () => prisma.notification.count({ where: { recipientId, read: false } });
    const before = await unread();
    expect(before).toBeGreaterThan(0);
    for (const bad of [{ not: "x" }, "a".repeat(65)] as unknown as string[]) {
      expect(await markNotificationReadAction(bad)).toMatchObject({ ok: false, error: "Check the form." });
    }
    expect(await unread()).toBe(before);
  });
});
