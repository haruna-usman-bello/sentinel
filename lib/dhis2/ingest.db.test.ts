import { afterAll, describe, expect, it, vi } from "vitest";

import { runIngestion } from "@/lib/dhis2/ingest";
import { fixtureTransport, type DataValue, type Dhis2Transport } from "@/lib/dhis2/client";
import { runDetection } from "@/lib/detector/run";
import { monthJustEnded } from "@/lib/domain";
import { prisma } from "@/lib/prisma";

/**
 * Exercises a whole cycle against the seeded database: a month arrives from
 * DHIS2, detection scores it, flags are raised and the people responsible
 * are notified. Everything the cycle writes is removed afterwards, so the
 * database is left as the seed made it.
 */

/** The month after the last one the seed loaded — nothing exists for it yet. */
async function freshPeriod(): Promise<string> {
  const last = await prisma.caseReport.findFirst({
    orderBy: { period: "desc" },
    select: { period: true },
  });
  const [year, month] = last!.period.split("-").map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
}

const ORG_UNITS: Record<string, string> = { F01: "OU_F01", F05: "OU_F05", F02: "OU_F02" };
const ELEMENTS: Record<string, string> = { Cholera: "DE_CHOL", Measles: "DE_MEAS" };

async function mapToDhis2() {
  for (const [code, orgUnit] of Object.entries(ORG_UNITS)) {
    await prisma.facility.update({ where: { code }, data: { dhis2OrgUnit: orgUnit } });
  }
  for (const [name, element] of Object.entries(ELEMENTS)) {
    await prisma.disease.update({ where: { name }, data: { dhis2DataElement: element } });
  }
}

async function unmap() {
  await prisma.facility.updateMany({ data: { dhis2OrgUnit: null } });
  await prisma.disease.updateMany({ data: { dhis2DataElement: null } });
}

async function cleanup(since: Date, period: string) {
  await prisma.flagLog.deleteMany({ where: { flag: { period } } });
  await prisma.flag.deleteMany({ where: { period } });
  await prisma.caseReport.deleteMany({ where: { period } });
  await prisma.notification.deleteMany({ where: { at: { gte: since } } });
  await prisma.activityLog.deleteMany({ where: { at: { gte: since } } });
  await prisma.ingestRun.deleteMany({ where: { at: { gte: since } } });
  await unmap();
}

describe("a monthly cycle", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("pulls a month, scores it, raises flags and notifies the right people", async () => {
    const period = await freshPeriod();
    const since = new Date();
    await mapToDhis2();

    // Zaria General Hospital reports a sharp rise in cholera; Tudun Wada Clinic
    // reports normally; Sabon Gari PHC, which has never missed a month, reports
    // nothing at all.
    const dhis2Period = period.replace("-", "");
    const values: DataValue[] = [
      { orgUnit: "OU_F01", dataElement: "DE_CHOL", period: dhis2Period, value: "58" },
      { orgUnit: "OU_F01", dataElement: "DE_MEAS", period: dhis2Period, value: "7" },
      { orgUnit: "OU_F05", dataElement: "DE_CHOL", period: dhis2Period, value: "9" },
      { orgUnit: "OU_F05", dataElement: "DE_MEAS", period: dhis2Period, value: "5" },
    ];

    try {
      const run = await runIngestion({ period, transport: fixtureTransport(values) });

      expect(run.status).toBe("warn"); // Sabon Gari PHC returned nothing
      expect(run.records).toBe(4);
      expect(run.detection).not.toBeNull();

      // The pull is recorded as a run of its own.
      const logged = await prisma.ingestRun.findFirst({ orderBy: { at: "desc" } });
      expect(logged?.records).toBe(4);

      // The months nothing arrived for are held as nulls, not left absent —
      // that is what the non-reporting rule reads.
      const silent = await prisma.caseReport.findMany({
        where: { facility: { code: "F02" }, period },
        select: { count: true },
      });
      expect(silent.length).toBeGreaterThan(0);
      expect(silent.every((r) => r.count === null)).toBe(true);

      const raised = await prisma.flag.findMany({
        where: { period },
        include: { facility: { select: { code: true } }, disease: { select: { name: true } } },
      });
      const summary = raised.map((f) => `${f.facility.code}/${f.disease.name}/${f.type}`).sort();

      expect(summary).toContain("F01/Cholera/statistical");
      expect(summary).toContain("F02/Measles/non_reporting");
      expect(summary).toContain("F02/Cholera/non_reporting");
      expect(summary).not.toContain("F05/Cholera/statistical"); // a normal month
      expect(summary).not.toContain("F01/Measles/statistical"); // steady at its usual level

      // Nothing was collected from the facilities that carry no organisation
      // unit, so they are not judged: an unmapped facility has not gone
      // silent, it has never been asked.
      const unmapped = raised.filter((f) => !(f.facility.code in ORG_UNITS));
      expect(unmapped).toEqual([]);

      const spike = raised.find((f) => f.facility.code === "F01" && f.type === "statistical")!;
      expect(spike.cases).toBe(58);
      expect(spike.zScore!).toBeGreaterThan(spike.thresholdK!);

      // The LGA's officer, its supervisor and the state coordinator are told;
      // nobody else is.
      const told = await prisma.notification.findMany({
        where: { at: { gte: since }, message: { contains: "Zaria General Hospital" } },
        select: { recipientName: true, message: true, scopeLga: true },
      });
      expect(told.map((n) => n.recipientName).sort()).toEqual([
        "Kaduna State Coordinator",
        "Zaria LGA Officer",
        "Zaria LGA Supervisor",
      ]);
      expect(told[0].message).toMatch(/Unusual rise — Zaria General Hospital \(Zaria LGA\), Cholera/);
      // The officer acts first, so their copy says where.
      const officer = told.find((n) => n.recipientName === "Zaria LGA Officer");
      expect(officer?.message).toMatch(/Open your worklist to investigate\.$/);
      expect(officer?.scopeLga).toBe("Zaria");

      const silence = await prisma.notification.findFirst({
        where: { at: { gte: since }, message: { contains: "Sabon Gari PHC" } },
        select: { recipientName: true, message: true },
      });
      expect(silence?.message).toMatch(/No report — Sabon Gari PHC \(Sabon Gari LGA\)/);

      // The run itself is on the record.
      const activity = await prisma.activityLog.findFirst({
        where: { at: { gte: since }, action: "Detection run completed" },
      });
      expect(activity?.actorName).toBe("Detection engine");
    } finally {
      await cleanup(since, period);
    }
  });

  it("leaves an existing flag and its decisions alone when detection re-runs", async () => {
    const period = await freshPeriod();
    const since = new Date();
    await mapToDhis2();
    const dhis2Period = period.replace("-", "");

    try {
      await runIngestion({
        period,
        transport: fixtureTransport([
          { orgUnit: "OU_F01", dataElement: "DE_CHOL", period: dhis2Period, value: "58" },
        ]),
      });

      const flag = await prisma.flag.findFirstOrThrow({
        where: { period, facility: { code: "F01" }, type: "statistical" },
      });
      // Someone picks it up and confirms it.
      await prisma.flag.update({ where: { id: flag.id }, data: { status: "confirmed" } });

      const second = await runDetection(period);
      expect(second.raised).toBe(0);

      const after = await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } });
      expect(after.status).toBe("confirmed");
      expect(await prisma.flag.count({ where: { period, facilityId: flag.facilityId, diseaseId: flag.diseaseId } })).toBe(1);
    } finally {
      await cleanup(since, period);
    }
  });

  it("does not expect a report for a disease no longer linked to DHIS2", async () => {
    const period = await freshPeriod();
    const since = new Date();
    await mapToDhis2();
    // Measles has past reports at these facilities, but is now unlinked.
    await prisma.disease.update({ where: { name: "Measles" }, data: { dhis2DataElement: null } });
    const dhis2Period = period.replace("-", "");

    try {
      await runIngestion({
        period,
        transport: fixtureTransport([
          { orgUnit: "OU_F01", dataElement: "DE_CHOL", period: dhis2Period, value: "9" },
        ]),
      });

      const measles = { period, disease: { name: "Measles" } };
      expect(await prisma.caseReport.count({ where: measles })).toBe(0);
      expect(await prisma.flag.count({ where: measles })).toBe(0);
    } finally {
      await cleanup(since, period); // unmaps every facility and disease, as the seed left them
    }
  });

  it("adds up a month DHIS2 splits by age or sex", async () => {
    const period = await freshPeriod();
    const since = new Date();
    await mapToDhis2();
    const dhis2Period = period.replace("-", "");

    try {
      // One value per part of the figure, as DHIS2 returns a disaggregated data element.
      await runIngestion({
        period,
        transport: fixtureTransport([
          { orgUnit: "OU_F01", dataElement: "DE_CHOL", period: dhis2Period, value: "20", categoryOptionCombo: "UNDER_5" },
          { orgUnit: "OU_F01", dataElement: "DE_CHOL", period: dhis2Period, value: "38", categoryOptionCombo: "5_AND_OVER" },
        ]),
      });

      const stored = await prisma.caseReport.findFirstOrThrow({
        where: { period, facility: { code: "F01" }, disease: { name: "Cholera" } },
      });
      expect(stored.count).toBe(58);
      const flag = await prisma.flag.findFirstOrThrow({
        where: { period, facility: { code: "F01" }, type: "statistical" },
      });
      expect(flag.cases).toBe(58);
    } finally {
      await cleanup(since, period);
    }
  });

  it("skips a negative count rather than storing or adding it", async () => {
    const period = await freshPeriod();
    const since = new Date();
    await mapToDhis2();
    const dhis2Period = period.replace("-", "");

    try {
      await runIngestion({
        period,
        transport: fixtureTransport([
          { orgUnit: "OU_F01", dataElement: "DE_CHOL", period: dhis2Period, value: "20", categoryOptionCombo: "UNDER_5" },
          { orgUnit: "OU_F01", dataElement: "DE_CHOL", period: dhis2Period, value: "-3", categoryOptionCombo: "5_AND_OVER" },
          { orgUnit: "OU_F05", dataElement: "DE_MEAS", period: dhis2Period, value: "-4" },
        ]),
      });

      const stored = await prisma.caseReport.findFirstOrThrow({
        where: { period, facility: { code: "F01" }, disease: { name: "Cholera" } },
      });
      expect(stored.count).toBe(20);
      expect(await prisma.caseReport.count({ where: { period, count: { lt: 0 } } })).toBe(0);
    } finally {
      await cleanup(since, period);
    }
  });

  it("keeps a whole number written as 12.0 and skips a value that is not a whole number, is missing, or is too large to store", async () => {
    const period = await freshPeriod();
    const since = new Date();
    await mapToDhis2();
    const dhis2Period = period.replace("-", "");
    const part = (value: string | null, categoryOptionCombo: string): DataValue => ({
      orgUnit: "OU_F01", dataElement: "DE_CHOL", period: dhis2Period, value, categoryOptionCombo,
    });

    try {
      const run = await runIngestion({
        period,
        transport: fixtureTransport([
          part("20", "A"),
          part(null, "B"), // a comment with no figure
          part("12abc", "C"),
          part("3.9", "D"),
          part("12.0", "F"), // a whole number from a DHIS2 NUMBER value type
          part("2147483648", "E"), // one above the largest count the database holds
          { orgUnit: "OU_F05", dataElement: "DE_CHOL", period: dhis2Period, value: "2147483647", categoryOptionCombo: "A" },
          { orgUnit: "OU_F05", dataElement: "DE_CHOL", period: dhis2Period, value: "5", categoryOptionCombo: "B" },
        ]),
      });
      expect(run.status).not.toBe("fail");

      const stored = await prisma.caseReport.findFirstOrThrow({
        where: { period, facility: { code: "F01" }, disease: { name: "Cholera" } },
      });
      expect(stored.count).toBe(32);
      // A total past the largest count is held at it, not lost with the whole pull.
      const capped = await prisma.caseReport.findFirstOrThrow({
        where: { period, facility: { code: "F05" }, disease: { name: "Cholera" } },
      });
      expect(capped.count).toBe(2147483647);
    } finally {
      await cleanup(since, period);
    }
  });

  it("says what is missing when nothing is linked to DHIS2, without asking it", async () => {
    const period = await freshPeriod();
    const since = new Date();
    const fetchDataValueSet = vi.fn(async () => []);
    const transport = {
      fetchDataValueSet,
      fetchOrganisationUnits: async () => [],
      fetchOrganisationUnitsById: async () => [],
    };

    try {
      const unlinked = await runIngestion({ period, transport });
      expect(unlinked.status).toBe("warn");
      expect(unlinked.note).toMatch(/^Nothing pulled: no facility on the register is linked to DHIS2 yet\./);

      // Facilities linked, diseases not.
      for (const [code, orgUnit] of Object.entries(ORG_UNITS)) {
        await prisma.facility.update({ where: { code }, data: { dhis2OrgUnit: orgUnit } });
      }
      const noDiseases = await runIngestion({ period, transport });
      expect(noDiseases.note).toMatch(/^Nothing pulled: no disease is linked to a DHIS2 data element yet\./);

      expect(fetchDataValueSet).not.toHaveBeenCalled();
    } finally {
      await cleanup(since, period);
    }
  });

  it("records a failed pull without changing any case count", async () => {
    const period = await freshPeriod();
    const since = new Date();
    await mapToDhis2();
    const before = await prisma.caseReport.count();

    try {
      const run = await runIngestion({
        period,
        transport: {
          fetchDataValueSet: async () => {
            throw new Error("connect ETIMEDOUT");
          },
          fetchOrganisationUnits: async () => [],
          fetchOrganisationUnitsById: async () => [],
        },
      });

      expect(run.status).toBe("fail");
      expect(run.detection).toBeNull();
      expect(run.note).toMatch(/detection did not run/);
      expect(await prisma.caseReport.count()).toBe(before);
      expect(await prisma.flag.count({ where: { period } })).toBe(0);

      const logged = await prisma.ingestRun.findFirst({ orderBy: { at: "desc" } });
      expect(logged?.status).toBe("fail");
    } finally {
      await cleanup(since, period);
    }
  });

  it("records a plain-http remote instance as a failed pull instead of throwing", async () => {
    const period = await freshPeriod();
    const since = new Date();
    await mapToDhis2();
    vi.stubEnv("DHIS2_BASE_URL", "http://dhis2.example.org");
    vi.stubEnv("DHIS2_PAT", "d2pat_test");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    try {
      const run = await runIngestion({ period });
      expect(run.status).toBe("fail");
      expect(run.note).toMatch(/must use https/);
      expect(fetchSpy).not.toHaveBeenCalled();
      const logged = await prisma.ingestRun.findFirst({ orderBy: { at: "desc" } });
      expect(logged?.status).toBe("fail");
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      await cleanup(since, period);
    }
  });

  it("pulls the month just ended when DHIS2 is connected and no month is named", async () => {
    const since = new Date();
    await mapToDhis2();
    // The pull fails after the period is asked for, so nothing is written for that month.
    const fetchDataValueSet = vi.fn<Dhis2Transport["fetchDataValueSet"]>(async () => {
      throw new Error("connect ETIMEDOUT");
    });

    try {
      const run = await runIngestion({
        transport: {
          ...fixtureTransport([]),
          fetchDataValueSet,
        },
      });

      expect(run.period).toBe(monthJustEnded());
      expect(fetchDataValueSet).toHaveBeenCalledOnce();
      expect(fetchDataValueSet.mock.calls[0][0].period).toBe(monthJustEnded().replace("-", ""));
    } finally {
      await cleanup(since, monthJustEnded());
    }
  });

  it("re-runs detection on the newest month held when DHIS2 is not connected", async () => {
    const since = new Date();
    vi.stubEnv("DHIS2_BASE_URL", "");
    const newest = await prisma.caseReport.findFirstOrThrow({
      orderBy: { period: "desc" },
      select: { period: true },
    });

    try {
      const run = await runIngestion();

      expect(run.period).toBe(newest.period);
      expect(run.status).toBe("warn");
      expect(run.detection).not.toBeNull();
      const logged = await prisma.ingestRun.findFirstOrThrow({ orderBy: { at: "desc" } });
      expect(logged.note).toContain(`already held for ${newest.period}`);
    } finally {
      vi.unstubAllEnvs();
      // Only what this run raised: the seed's own flags for that month stay.
      await prisma.flagLog.deleteMany({ where: { flag: { raisedAt: { gte: since } } } });
      await prisma.flag.deleteMany({ where: { raisedAt: { gte: since } } });
      await prisma.notification.deleteMany({ where: { at: { gte: since } } });
      await prisma.activityLog.deleteMany({ where: { at: { gte: since } } });
      await prisma.ingestRun.deleteMany({ where: { at: { gte: since } } });
    }
  });
});
