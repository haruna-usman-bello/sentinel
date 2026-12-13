import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createAccountAction,
  resetAccountPasswordAction,
  toggleAccountAction,
  updateAccountAction,
} from "@/lib/actions/accounts";
import { importFacilitiesAction, previewFacilityImportAction } from "@/lib/actions/facilities";
import { transitionFlagAction } from "@/lib/actions/flags";
import { setDiseaseMappingAction, setFacilityMappingAction } from "@/lib/actions/mapping";
import { requestRefreshAction, setAlertLevelAction } from "@/lib/actions/system";
import type { ImportRow } from "@/lib/dhis2/org-units";
import { prisma } from "@/lib/prisma";
import { signedIn } from "@/lib/test/db-setup";
import type { SessionUser } from "@/lib/types";

/**
 * Each protected action, called by a role that may not use it, is refused
 * and leaves every row it could touch exactly as it was.
 */

const OFFICER = "officer.zaria@example.org";
const SUPERVISOR = "supervisor.zaria@example.org";
const STATE = "state.kaduna@example.org";
const NATIONAL = "national@ncdc.example.org";
const SYSADMIN = "sysadmin@ncdc.example.org";

/** Seeded officer the account actions aim at; every role below may see them, none may manage them. */
const TARGET = "officer.giwa@example.org";
const NEW_EMAIL = "denied.roles.new@example.org";

async function signInAs(email: string) {
  const u = await prisma.user.findUniqueOrThrow({ where: { email } });
  signedIn.user = {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    state: u.stateName ?? undefined,
    lga: u.lgaName ?? undefined,
    phone: u.phone ?? undefined,
  } satisfies SessionUser;
}

/** Every row these actions write: accounts, credentials, sessions, mappings, alert levels and the activity log. */
async function snapshot() {
  return {
    users: await prisma.user.findMany({
      select: { id: true, name: true, email: true, role: true, stateName: true, lgaName: true, phone: true, active: true, deactivationNote: true },
      orderBy: { id: "asc" },
    }),
    credentials: await prisma.account.findMany({ select: { id: true, userId: true, password: true }, orderBy: { id: "asc" } }),
    sessions: await prisma.session.count(),
    facilities: await prisma.facility.findMany({
      select: { id: true, code: true, name: true, dhis2OrgUnit: true },
      orderBy: { id: "asc" },
    }),
    diseases: await prisma.disease.findMany({
      select: { id: true, dhis2DataElement: true, alertLevelK: true, setAt: true, setById: true },
      orderBy: { id: "asc" },
    }),
    flags: await prisma.flag.findMany({ select: { id: true, status: true }, orderBy: { id: "asc" } }),
    flagLog: await prisma.flagLog.count(),
    activity: await prisma.activityLog.count(),
  };
}

async function expectRefusedUnchanged(call: () => Promise<unknown>, error: string) {
  const before = await snapshot();
  expect(await call()).toMatchObject({ ok: false, error });
  expect(await snapshot()).toEqual(before);
}

const IMPORT_ROW: ImportRow = {
  orgUnit: "DENIEDunit1",
  name: "Denied Health Post",
  code: "D01",
  state: "Kaduna",
  lga: "Zaria",
  lgaOrgUnit: "LZariaunit7",
  location: null,
  outcome: "new",
};

const newAccount = (role: string) => ({
  name: "Denied Roles Test",
  role,
  state: "Kaduna",
  lga: "Zaria",
  phone: "",
  email: NEW_EMAIL,
});

let targetId: string;
let facilityId: string;
let diseaseId: string;

beforeAll(async () => {
  targetId = (await prisma.user.findUniqueOrThrow({ where: { email: TARGET } })).id;
  facilityId = (await prisma.facility.findFirstOrThrow({ orderBy: { code: "asc" } })).id;
  diseaseId = (await prisma.disease.findFirstOrThrow({ where: { name: "Cholera" } })).id;
});

afterAll(async () => {
  signedIn.user = null;
  await prisma.$disconnect();
});

describe.each([
  ["an officer", OFFICER],
  ["a supervisor", SUPERVISOR],
  ["the national coordinator", NATIONAL],
])("account actions as %s", (_, email) => {
  const notYours = "That account is not yours to manage.";
  beforeAll(() => signInAs(email));

  it("cannot create an account", async () => {
    await expectRefusedUnchanged(() => createAccountAction(newAccount("officer")), "Your role does not manage accounts.");
  });

  it("cannot rename an account", async () => {
    await expectRefusedUnchanged(() => updateAccountAction({ accountId: targetId, name: "Taken Over", phone: "" }), notYours);
  });

  it("cannot deactivate an account", async () => {
    await expectRefusedUnchanged(() => toggleAccountAction(targetId), notYours);
  });

  it("cannot reset an account's password", async () => {
    await expectRefusedUnchanged(() => resetAccountPasswordAction(targetId), notYours);
  });
});

describe("account creation as a state coordinator", () => {
  beforeAll(() => signInAs(STATE));

  it.each(["state", "national"])("cannot create a %s account", async (role) => {
    await expectRefusedUnchanged(
      () => createAccountAction(newAccount(role)),
      "A state coordinator can create officer and supervisor accounts only.",
    );
  });

  it("cannot create a sysadmin account", async () => {
    // The form offers no such role, so it fails the schema before the role check.
    await expectRefusedUnchanged(() => createAccountAction(newAccount("sysadmin")), "Check the form.");
  });

  it("cannot create an officer posted in another state", async () => {
    await expectRefusedUnchanged(
      () => createAccountAction({ ...newAccount("officer"), state: "Kano", lga: "Nasarawa" }),
      "You can only create accounts posted in Kaduna State.",
    );
  });
});

describe("flag decisions as the system administrator", () => {
  beforeAll(() => signInAs(SYSADMIN));

  it("cannot move a flag on", async () => {
    const flag = await prisma.flag.findFirstOrThrow({ where: { status: "pending" }, orderBy: { id: "asc" } });
    await expectRefusedUnchanged(
      () => transitionFlagAction({ flagId: flag.id, to: "investigating", note: "" }),
      "That flag is not visible to your role.",
    );
  });
});

describe("DHIS2 mapping and the facility import as a state coordinator", () => {
  beforeAll(() => signInAs(STATE));

  it("cannot map a facility", async () => {
    await expectRefusedUnchanged(
      () => setFacilityMappingAction({ facilityId, orgUnit: "ImspTQPwCqd" }),
      "Only the system administrator sets the DHIS2 mapping.",
    );
  });

  it("cannot map a disease", async () => {
    await expectRefusedUnchanged(
      () => setDiseaseMappingAction({ diseaseId, dataElement: "FTRrcoaog83" }),
      "Only the system administrator sets the DHIS2 mapping.",
    );
  });

  it("cannot preview the facility import", async () => {
    await expectRefusedUnchanged(
      () => previewFacilityImportAction(),
      "Only the system administrator imports the facility register.",
    );
  });

  it("cannot import facilities", async () => {
    await expectRefusedUnchanged(
      () => importFacilitiesAction([IMPORT_ROW]),
      "Only the system administrator imports the facility register.",
    );
  });
});

describe.each([
  ["an officer", OFFICER],
  ["a supervisor", SUPERVISOR],
])("data refresh as %s", (_, email) => {
  beforeAll(() => signInAs(email));

  it("is refused", async () => {
    await expectRefusedUnchanged(
      () => requestRefreshAction(),
      "Data refreshes are run by the coordinators and the administrator.",
    );
  });
});

describe.each([
  ["a state coordinator", STATE],
  ["the system administrator", SYSADMIN],
])("alert level as %s", (_, email) => {
  beforeAll(() => signInAs(email));

  it("cannot be changed", async () => {
    await expectRefusedUnchanged(
      () => setAlertLevelAction({ disease: "Cholera", k: 3.5 }),
      "Only the national coordinator can change an alert level.",
    );
  });
});
