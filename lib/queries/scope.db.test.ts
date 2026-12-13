import { describe, expect, it } from "vitest";

import { FACILITIES, NOTIFICATIONS } from "@/lib/data";
import { prisma } from "@/lib/prisma";
import { notificationScope } from "@/lib/queries/notifications";
import { facilityScope } from "@/lib/queries/shared";

const officer = { state: "Kaduna", lga: "Zaria" };
const state = { state: "Kaduna" };

async function facilityCodes(where: NonNullable<ReturnType<typeof facilityScope>>) {
  const rows = await prisma.facility.findMany({ where, select: { code: true } });
  return rows.map((r) => r.code).sort();
}

const seededCodes = (keep: (f: (typeof FACILITIES)[number]) => boolean) =>
  FACILITIES.filter(keep).map((f) => f.code).sort();

describe("facilityScope", () => {
  it("limits an LGA officer to their own LGA", async () => {
    const where = facilityScope(officer);
    expect(where).toEqual({ stateName: "Kaduna", lgaName: "Zaria" });
    expect(await facilityCodes(where!)).toEqual(seededCodes((f) => f.state === "Kaduna" && f.lga === "Zaria"));
  });

  it("limits a state coordinator to their own state", async () => {
    const where = facilityScope(state);
    expect(where).toEqual({ stateName: "Kaduna" });
    expect(await facilityCodes(where!)).toEqual(seededCodes((f) => f.state === "Kaduna"));
  });

  it("gives the national tier every facility", async () => {
    const where = facilityScope({});
    expect(where).toEqual({});
    expect(await facilityCodes(where!)).toEqual(seededCodes(() => true));
  });

  it("gives the administrator nothing", () => {
    expect(facilityScope({ none: true })).toBeNull();
  });
});

async function notificationKeys(where: NonNullable<ReturnType<typeof notificationScope>>) {
  const rows = await prisma.notification.findMany({ where, select: { recipientName: true, scopeState: true, scopeLga: true } });
  return rows.map((r) => `${r.recipientName}|${r.scopeState ?? ""}|${r.scopeLga ?? ""}`).sort();
}

const seededNotifications = (keep: (n: (typeof NOTIFICATIONS)[number]) => boolean) =>
  NOTIFICATIONS.filter(keep).map((n) => `${n.recipient}|${n.scope.state ?? ""}|${n.scope.lga ?? ""}`).sort();

describe("notificationScope", () => {
  it("limits an LGA officer to dispatches addressed to their LGA", async () => {
    const where = notificationScope(officer, "officer");
    expect(where).toEqual({ scopeState: "Kaduna", scopeLga: "Zaria" });
    const rows = await notificationKeys(where!);
    expect(rows).toEqual(seededNotifications((n) => n.scope.lga === "Zaria"));
    expect(rows).toHaveLength(1);
  });

  it("gives a state coordinator everything sent within the state, but no national-only dispatch", async () => {
    const where = notificationScope(state, "state");
    expect(where).toEqual({ scopeState: "Kaduna" });
    const rows = await notificationKeys(where!);
    expect(rows).toEqual(seededNotifications((n) => n.scope.state === "Kaduna"));
    expect(rows.some((r) => r.split("|")[1] === "")).toBe(false);
  });

  it("gives the national tier every dispatch", async () => {
    const where = notificationScope({}, "national");
    expect(where).toEqual({});
    expect(await notificationKeys(where!)).toEqual(seededNotifications(() => true));
  });

  it("gives the administrator nothing", () => {
    expect(notificationScope({ none: true }, "sysadmin")).toBeNull();
  });
});
