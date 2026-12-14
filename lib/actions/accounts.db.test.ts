import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { resetAccountPasswordAction, toggleAccountAction, updateAccountAction } from "@/lib/actions/accounts";
import { prisma } from "@/lib/prisma";
import { listAccounts } from "@/lib/queries/accounts";
import { scopeOf } from "@/lib/roles";
import { signedIn } from "@/lib/test/db-setup";
import type { SessionUser } from "@/lib/types";

const PEER_EMAIL = "state.kaduna.peer@example.org";
const OFFICER_EMAIL = "officer.kaduna.temp@example.org";
const OTHER_STATE_EMAIL = "officer.kano.temp@example.org";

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

const peerRow = () =>
  prisma.user.findUniqueOrThrow({
    where: { email: PEER_EMAIL },
    select: { name: true, active: true, accounts: { select: { password: true } } },
  });

/** Leaves the seeded database as it was: the two accounts made here and the log lines they caused go. */
async function cleanUp() {
  await prisma.$transaction([
    prisma.user.deleteMany({ where: { email: { in: [PEER_EMAIL, OFFICER_EMAIL, OTHER_STATE_EMAIL] } } }),
    prisma.activityLog.deleteMany({ where: { kind: "account", at: { gt: new Date(Date.now() - 60_000) } } }),
  ]);
}

describe("a state coordinator administering accounts", () => {
  let peerId: string;
  let officerId: string;
  let otherStateId: string;

  beforeAll(async () => {
    await cleanUp();
    // The seed has one Kaduna coordinator; the peer is made here, with a credential to compare.
    const peer = await prisma.user.create({
      data: {
        name: "Kaduna Deputy Coordinator",
        email: PEER_EMAIL,
        role: "state",
        stateName: "Kaduna",
        accounts: { create: { providerId: "credential", accountId: PEER_EMAIL, password: "peer-hash" } },
      },
    });
    peerId = peer.id;
    const officer = await prisma.user.create({
      data: { name: "Kaduna Temp Officer", email: OFFICER_EMAIL, role: "officer", stateName: "Kaduna", lgaName: "Zaria" },
    });
    officerId = officer.id;
    const other = await prisma.user.create({
      data: { name: "Kano Temp Officer", email: OTHER_STATE_EMAIL, role: "officer", stateName: "Kano", lgaName: "Nasarawa" },
    });
    otherStateId = other.id;
  });
  beforeEach(async () => {
    signedIn.user = await userByEmail("state.kaduna@example.org");
  });
  afterAll(async () => {
    signedIn.user = null;
    await cleanUp();
    await prisma.$disconnect();
  });

  const refused = { ok: false, error: "That account is not yours to manage." };
  const untouched = { name: "Kaduna Deputy Coordinator", active: true, accounts: [{ password: "peer-hash" }] };

  it("cannot reset a peer coordinator's password", async () => {
    expect(await resetAccountPasswordAction(peerId)).toMatchObject(refused);
    expect(await peerRow()).toEqual(untouched);
  });

  it("cannot deactivate a peer coordinator", async () => {
    expect(await toggleAccountAction(peerId)).toMatchObject(refused);
    expect(await peerRow()).toEqual(untouched);
  });

  it("cannot rename a peer coordinator", async () => {
    expect(await updateAccountAction({ accountId: peerId, name: "Taken Over", phone: "" })).toMatchObject(refused);
    expect(await peerRow()).toEqual(untouched);
  });

  it("can still reset an officer in their state", async () => {
    const result = await resetAccountPasswordAction(officerId);
    expect(result.ok).toBe(true);
    expect(result.temporaryPassword).toBeTruthy();
    expect(await prisma.account.count({ where: { userId: officerId, providerId: "credential" } })).toBe(1);
  });

  it("can still deactivate and rename an officer in their state", async () => {
    expect(await updateAccountAction({ accountId: officerId, name: "Kaduna Renamed Officer", phone: "" })).toMatchObject({ ok: true });
    expect(await toggleAccountAction(officerId)).toMatchObject({ ok: true });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: officerId }, select: { name: true, active: true } })).toEqual({
      name: "Kaduna Renamed Officer",
      active: false,
    });
  });

  it("cannot act on an officer in another state", async () => {
    const before = { name: "Kano Temp Officer", active: true };
    const row = () => prisma.user.findUniqueOrThrow({ where: { id: otherStateId }, select: { name: true, active: true } });
    expect(await resetAccountPasswordAction(otherStateId)).toMatchObject(refused);
    expect(await toggleAccountAction(otherStateId)).toMatchObject(refused);
    expect(await updateAccountAction({ accountId: otherStateId, name: "Taken Over", phone: "" })).toMatchObject(refused);
    expect(await row()).toEqual(before);
    expect(await prisma.account.count({ where: { userId: otherStateId } })).toBe(0);
  });

  it("refuses an account ID that is not a short string, changing nothing", async () => {
    const snapshot = async () => ({
      users: await prisma.user.findMany({ select: { id: true, name: true, active: true }, orderBy: { id: "asc" } }),
      credentials: await prisma.account.findMany({ select: { id: true, password: true }, orderBy: { id: "asc" } }),
    });
    const before = await snapshot();
    const checkForm = { ok: false, error: "Check the form." };
    for (const bad of [{ not: "x" }, "a".repeat(65)] as unknown as string[]) {
      expect(await toggleAccountAction(bad)).toMatchObject(checkForm);
      expect(await resetAccountPasswordAction(bad)).toMatchObject(checkForm);
    }
    expect(await snapshot()).toEqual(before);
  });

  it("lists no state-role account", async () => {
    const me = signedIn.user!;
    const accounts = await listAccounts(scopeOf(me), me.role);
    expect(accounts.some((a) => a.email === OFFICER_EMAIL)).toBe(true);
    expect(accounts.some((a) => a.email === OTHER_STATE_EMAIL)).toBe(false);
    expect(accounts.filter((a) => a.role === "state")).toEqual([]);
  });
});
