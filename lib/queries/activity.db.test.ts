import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import { listActivity } from "@/lib/queries/activity";

/** Marks this run's rows so they can be told apart and removed afterwards. */
const tag = `activity-test-${Date.now()}`;

const rows = {
  failed: { actorName: "unknown@example.org", stateName: null, kind: "auth", action: "Sign-in failed" },
  national: { actorName: "National Coordinator", stateName: null, kind: "auth", action: "Signed in" },
  kaduna: { actorName: "Kaduna Coordinator", stateName: "Kaduna", kind: "config", action: "Settings changed" },
  other: { actorName: "Kano Coordinator", stateName: "Kano", kind: "account", action: "Account created" },
} as const;

const ids: Record<keyof typeof rows, string> = { failed: "", national: "", kaduna: "", other: "" };

beforeAll(async () => {
  for (const key of Object.keys(rows) as (keyof typeof rows)[]) {
    const row = await prisma.activityLog.create({ data: { ...rows[key], detail: tag } });
    ids[key] = row.id;
  }
});

afterAll(async () => {
  await prisma.activityLog.deleteMany({ where: { detail: tag } });
});

describe("listActivity for a state coordinator", () => {
  it("shows only their own state's rows, never stateless auth events or other states", async () => {
    const seen = new Set((await listActivity({ state: "Kaduna" }, "state")).map((e) => e.id));
    expect(seen.has(ids.kaduna)).toBe(true);
    expect(seen.has(ids.failed)).toBe(false);
    expect(seen.has(ids.national)).toBe(false);
    expect(seen.has(ids.other)).toBe(false);
  });

  it("still shows the national coordinator every row", async () => {
    const seen = new Set((await listActivity({}, "national")).map((e) => e.id));
    for (const id of Object.values(ids)) expect(seen.has(id)).toBe(true);
  });
});
