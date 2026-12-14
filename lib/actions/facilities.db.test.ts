import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { importFacilitiesAction, previewFacilityImportAction } from "@/lib/actions/facilities";
import { planImport, type ImportRow, type LevelMap, type LgaRef } from "@/lib/dhis2/org-units";
import { prisma } from "@/lib/prisma";
import { signedIn } from "@/lib/test/db-setup";

/** The register as the browser sends it back: these arrive from a client, so each is checked before any write. */

const GOOD: ImportRow = {
  orgUnit: "NEWorgunit7",
  name: "Kwangila Health Post",
  code: "K78",
  state: "Kaduna",
  lga: "Zaria",
  lgaOrgUnit: "LZariaunit7",
  location: { lat: 11.08, lng: 7.7 },
  outcome: "new",
};

const checkForm = { ok: false, error: "Check the form." };
const facilities = () =>
  prisma.facility.findMany({ select: { code: true, dhis2OrgUnit: true, latitude: true }, orderBy: { code: "asc" } });

async function cleanUp() {
  await prisma.facility.deleteMany({ where: { code: { in: [GOOD.code, "K79", "K80"] } } });
  await prisma.activityLog.deleteMany({ where: { action: "Facility register imported from DHIS2" } });
}

describe("the facility import actions", () => {
  beforeAll(async () => {
    await cleanUp();
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "sysadmin" } });
    signedIn.user = { id: admin.id, name: admin.name, email: admin.email, role: admin.role };
  });
  afterAll(async () => {
    signedIn.user = null;
    await cleanUp();
    await prisma.$disconnect();
  });

  it.each<[string, unknown]>([
    ["an extra key", { ...GOOD, id: "forced-id" }],
    ["coordinates out of range", { ...GOOD, location: { lat: 91, lng: 7.7 } }],
    ["a coordinate that is not finite", { ...GOOD, location: { lat: Number.POSITIVE_INFINITY, lng: 7.7 } }],
    ["an organisation unit that is not a DHIS2 ID", { ...GOOD, orgUnit: "not a uid" }],
    ["an over-long name", { ...GOOD, name: "x".repeat(1000) }],
  ])("refuses a row with %s and writes nothing", async (_, row) => {
    const before = await facilities();
    expect(await importFacilitiesAction([row as ImportRow])).toMatchObject(checkForm);
    expect(await facilities()).toEqual(before);
  });

  it("refuses rows that are not a list, and a malformed LGA", async () => {
    const before = await facilities();
    expect(await importFacilitiesAction({ not: "x" } as unknown as ImportRow[])).toMatchObject(checkForm);
    const badLga = { orgUnit: "l-Zaria", state: "Kaduna", lga: "Zaria" } as LgaRef;
    expect(await importFacilitiesAction([GOOD], [badLga])).toMatchObject(checkForm);
    expect(await facilities()).toEqual(before);
  });

  it("refuses levels that are not whole numbers", async () => {
    const levels = { state: "2", lga: 3, facility: 4 } as unknown as LevelMap;
    expect(await previewFacilityImportAction(levels)).toEqual(checkForm);
  });

  it("accepts renamed and remapped rows exactly as the preview plans them", async () => {
    const known = [
      { code: "K79", name: "Old Name Clinic", lga: "Zaria", state: "Kaduna", orgUnit: "RENorgunit7", location: null },
      { code: "K80", name: "Unmapped Clinic", lga: "Zaria", state: "Kaduna", orgUnit: null, location: { lat: 11, lng: 7.6 } },
    ];
    const rows = planImport(
      [
        { ...GOOD, orgUnit: "RENorgunit7", code: "K79", name: "New Name Clinic" },
        { ...GOOD, orgUnit: "REMorgunit7", code: "K80", name: "Unmapped Clinic" },
      ],
      known,
    );
    expect(rows.map((r) => r.outcome)).toEqual(["renamed", "remapped"]);
    // The register row rides along whole, location and all.
    expect(rows[1].existing).toMatchObject({ lga: "Zaria", location: { lat: 11, lng: 7.6 } });

    expect(await importFacilitiesAction(rows)).toMatchObject({ ok: true });
    expect(await prisma.facility.findMany({ where: { code: { in: ["K79", "K80"] } }, select: { code: true, name: true, dhis2OrgUnit: true }, orderBy: { code: "asc" } })).toEqual([
      { code: "K79", name: "New Name Clinic", dhis2OrgUnit: "RENorgunit7" },
      { code: "K80", name: "Unmapped Clinic", dhis2OrgUnit: "REMorgunit7" },
    ]);
  });

  it("still imports a well-formed row", async () => {
    expect(await importFacilitiesAction([GOOD])).toMatchObject({ ok: true });
    expect(await prisma.facility.findUniqueOrThrow({ where: { code: GOOD.code } })).toMatchObject({
      dhis2OrgUnit: GOOD.orgUnit,
      latitude: 11.08,
      longitude: 7.7,
    });
  });
});
