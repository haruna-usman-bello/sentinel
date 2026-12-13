import { afterAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import { reportsArrived } from "@/lib/queries/system";

/** F16: an all-clear needs reports behind it; a month without any has nothing to judge. */
describe("reportsArrived", () => {
  afterAll(async () => {
    await prisma.facility.deleteMany({ where: { code: { in: ["F16-TEST", "F16-NULL"] } } });
  });

  it("is true for a month and scope with reports", async () => {
    expect(await reportsArrived({ state: "Kaduna", lga: "Zaria" }, "2026-08")).toBe(true);
    expect(await reportsArrived({}, "2026-08")).toBe(true);
  });

  it("is false for a month nothing was collected for", async () => {
    expect(await reportsArrived({ state: "Kaduna", lga: "Zaria" }, "2031-01")).toBe(false);
  });

  it("is false for an LGA with no reporting facilities, and for no scope", async () => {
    expect(await reportsArrived({ state: "Kaduna", lga: "Nowhere" }, "2026-08")).toBe(false);
    expect(await reportsArrived({ none: true }, "2026-08")).toBe(false);
  });

  it("does not count other areas' reports toward a scope whose own facility sent none", async () => {
    await prisma.facility.create({
      data: { code: "F16-TEST", name: "F16 Test PHC", lgaName: "F16 LGA", stateName: "F16 State" },
    });
    expect(await reportsArrived({}, "2026-08")).toBe(true);
    expect(await reportsArrived({ state: "F16 State", lga: "F16 LGA" }, "2026-08")).toBe(false);
    expect(await reportsArrived({ state: "F16 State" }, "2026-08")).toBe(false);
  });

  it("does not count rows ingestion saved without a figure as reports", async () => {
    const disease = await prisma.disease.findFirstOrThrow({ select: { id: true } });
    await prisma.facility.create({
      data: {
        code: "F16-NULL",
        name: "F16 Silent PHC",
        lgaName: "F16 Silent LGA",
        stateName: "F16 Silent State",
        caseReports: { create: { diseaseId: disease.id, period: "2026-08", count: null } },
      },
    });
    expect(await reportsArrived({ state: "F16 Silent State", lga: "F16 Silent LGA" }, "2026-08")).toBe(false);
    expect(await reportsArrived({ state: "F16 Silent State" }, "2026-08")).toBe(false);
  });
});
