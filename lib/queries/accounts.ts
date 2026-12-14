import "server-only";

import type { Prisma } from "@/lib/generated/prisma/client";
import { ZONES } from "@/lib/geography";
import { prisma } from "@/lib/prisma";
import type { AccountRecord, Role, Scope } from "@/lib/types";

const select = {
  id: true,
  name: true,
  email: true,
  role: true,
  stateName: true,
  lgaName: true,
  phone: true,
  active: true,
  deactivationNote: true,
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof select }>;

export function toAccount(u: UserRow): AccountRecord {
  return {
    id: u.id,
    name: u.name,
    role: u.role,
    state: u.stateName ?? "—",
    lga: u.lgaName ?? "—",
    phone: u.phone ?? "",
    email: u.email,
    active: u.active,
    note: u.deactivationNote ?? undefined,
  };
}

/**
 * Prisma `where` for the accounts a role administers: the administrator
 * every account, a state coordinator the officers and supervisors posted in
 * their state (never a peer coordinator, nor themselves). Null for a role
 * that administers none.
 */
export function accountScope(scope: Scope, role: Role): Prisma.UserWhereInput | null {
  if (role === "sysadmin") return {};
  if (role === "state" && scope.state) return { stateName: scope.state, role: { in: ["officer", "supervisor"] } };
  return null;
}

export async function listAccounts(scope: Scope, role: Role): Promise<AccountRecord[]> {
  const where = accountScope(scope, role);
  if (!where) return [];
  const rows = await prisma.user.findMany({ where, select, orderBy: { createdAt: "asc" } });
  return rows.map(toAccount);
}

export interface PostingOptions {
  states: string[];
  lgasByState: Record<string, string[]>;
}

/**
 * The states and LGAs an account can be posted to. Every state is on offer
 * from the start — a fresh deployment has no facilities, and its first state
 * coordinators should not wait on the register. LGAs come only from where a
 * facility reports from or an account already sits: an LGA account scoped to
 * a name no facility carries would see nothing.
 */
export async function listPostings(scope: Scope, role: Role): Promise<PostingOptions> {
  const isSysadmin = role === "sysadmin";
  const [facilities, users] = await Promise.all([
    prisma.facility.findMany({
      where: isSysadmin ? {} : { stateName: scope.state ?? "" },
      distinct: ["stateName", "lgaName"],
      select: { stateName: true, lgaName: true },
    }),
    prisma.user.findMany({
      where: { stateName: isSysadmin ? { not: null } : (scope.state ?? "") },
      distinct: ["stateName", "lgaName"],
      select: { stateName: true, lgaName: true },
    }),
  ]);
  const lgasByState: Record<string, Set<string>> = {};
  const known = isSysadmin ? Object.values(ZONES).flat() : scope.state ? [scope.state] : [];
  for (const state of known) lgasByState[state] = new Set();
  for (const row of [...facilities, ...users]) {
    if (!row.stateName) continue;
    lgasByState[row.stateName] ??= new Set();
    if (row.lgaName) lgasByState[row.stateName].add(row.lgaName);
  }
  const states = Object.keys(lgasByState).sort();
  return {
    states,
    lgasByState: Object.fromEntries(states.map((s) => [s, [...lgasByState[s]].sort()])),
  };
}

/** How many other sessions are open on an account besides the one given. */
export async function otherSessionCount(userId: string, sessionId: string): Promise<number> {
  return prisma.session.count({
    where: { userId, id: { not: sessionId }, expiresAt: { gt: new Date() } },
  });
}
