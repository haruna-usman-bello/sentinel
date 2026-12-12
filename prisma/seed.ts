/**
 * Seeds a database with the reference dataset the UI was built against, so the
 * first real database looks exactly like the demo. Destructive and idempotent:
 * every surveillance table is cleared and rebuilt on each run.
 *
 *   npx prisma db seed
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { generateId } from "better-auth";
import { config } from "dotenv";
import { hashPassword } from "better-auth/crypto";

import { isLocalDatabaseUrl } from "../lib/db-guard";
import { recommendLevel } from "../lib/detector/evaluate";
import { runEvaluation } from "../lib/detector/persist";
import {
  ACCOUNTS,
  ACTIVITY,
  COMPLETENESS,
  DISEASES,
  FACILITIES,
  FLAGS,
  FLAG_LOGS,
  INGEST_RUNS,
  LAST_DETECTION_RUN,
  LGA_OUTLINES,
  NOTIFICATIONS,
  THRESHOLDS,
  caseSeries,
} from "../lib/data";
import { PrismaClient } from "../lib/generated/prisma/client";

/** Every account in the reference dataset signs in with this until it is changed. */
const DEFAULT_PASSWORD = process.env.SEED_PASSWORD ?? "password123";

/** Timestamps in the dataset are West Africa Time. */
function wat(stamp: string): Date {
  return new Date(`${stamp.replace(" ", "T")}:00+01:00`);
}

/** "2026-08" → first instant of that month, WAT. */
function periodStart(period: string): Date {
  return new Date(`${period}-01T00:00:00+01:00`);
}

// The seed wipes every table, so refuse anything but a local database unless the shell says otherwise.
const shellAllowRemote = process.env.SEED_ALLOW_REMOTE;
const dotenv = config();
if (shellAllowRemote === undefined && dotenv.parsed?.SEED_ALLOW_REMOTE !== undefined) {
  console.error("Refusing to seed: SEED_ALLOW_REMOTE is set in a .env file. Set it in the shell only.");
  process.exit(1);
}
if (shellAllowRemote !== "1") {
  for (const name of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const url = process.env[name];
    if (name === "DIRECT_URL" && url === undefined) continue;
    if (!isLocalDatabaseUrl(url ?? "")) {
      console.error(
        `Refusing to seed: ${name} is not a local database (localhost, 127.0.0.1 or [::1]). ` +
          "The seed clears every table. Set SEED_ALLOW_REMOTE=1 in the shell to seed it anyway.",
      );
      process.exit(1);
    }
  }
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main() {
  console.log("Clearing surveillance tables…");
  await prisma.$transaction([
    prisma.flagLog.deleteMany(),
    prisma.flag.deleteMany(),
    prisma.caseReport.deleteMany(),
    prisma.notification.deleteMany(),
    prisma.activityLog.deleteMany(),
    prisma.reportingCompleteness.deleteMany(),
    prisma.ingestRun.deleteMany(),
    prisma.detectorSweep.deleteMany(),
    prisma.facility.deleteMany(),
    prisma.lgaBoundary.deleteMany(),
    prisma.disease.deleteMany(),
    prisma.session.deleteMany(),
    prisma.account.deleteMany(),
    prisma.verification.deleteMany(),
    prisma.user.deleteMany(),
  ]);

  console.log(`Users (${ACCOUNTS.length})…`);
  const passwordHash = await hashPassword(DEFAULT_PASSWORD);
  const userIdByName = new Map<string, string>();
  for (const account of ACCOUNTS) {
    // Better Auth recognises a credential account only when its accountId is the user's own id.
    const id = generateId();
    const user = await prisma.user.create({
      data: {
        id,
        name: account.name,
        email: account.email,
        emailVerified: true,
        role: account.role,
        stateName: account.state === "—" ? null : account.state,
        lgaName: account.lga === "—" ? null : account.lga,
        phone: account.phone || null,
        active: account.active,
        deactivationNote: account.note ?? null,
        accounts: {
          create: {
            providerId: "credential",
            accountId: id,
            password: passwordHash,
          },
        },
      },
    });
    userIdByName.set(account.name, user.id);
  }

  console.log(`Diseases (${DISEASES.length})…`);
  const diseaseIdByName = new Map<string, string>();
  for (const name of DISEASES) {
    const threshold = THRESHOLDS.find((t) => t.disease === name);
    const disease = await prisma.disease.create({
      data: {
        name,
        alertLevelK: threshold?.k ?? 2.0,
        setAt: threshold ? wat(threshold.setAt) : new Date(),
        setById: threshold ? (userIdByName.get(threshold.setBy) ?? null) : null,
      },
    });
    diseaseIdByName.set(name, disease.id);
  }

  console.log(`Facilities (${FACILITIES.length})…`);
  const facilityIdByCode = new Map<string, string>();
  for (const facility of FACILITIES) {
    const row = await prisma.facility.create({
      data: {
        code: facility.code,
        name: facility.name,
        lgaName: facility.lga,
        stateName: facility.state,
        latitude: facility.lat ?? null,
        longitude: facility.lng ?? null,
      },
    });
    facilityIdByCode.set(facility.code, row.id);
  }

  console.log(`LGA outlines (${LGA_OUTLINES.length})…`);
  for (const { state, lga, outline } of LGA_OUTLINES) {
    await prisma.lgaBoundary.create({ data: { stateName: state, lgaName: lga, shape: [[outline]] } });
  }

  console.log("Case reports…");
  let reports = 0;
  for (const facility of FACILITIES) {
    for (const disease of Object.keys(facility.baseline)) {
      const series = caseSeries(facility.code, disease, FLAGS);
      await prisma.caseReport.createMany({
        data: series.map((point) => ({
          facilityId: facilityIdByCode.get(facility.code)!,
          diseaseId: diseaseIdByName.get(disease)!,
          period: point.period,
          count: point.count,
          ingestedAt: periodStart(point.period),
        })),
      });
      reports += series.length;
    }
  }
  console.log(`  ${reports} rows`);

  console.log(`Flags (${FLAGS.length})…`);
  const flagIdByLegacyId = new Map<string, string>();
  for (const flag of FLAGS) {
    const row = await prisma.flag.create({
      data: {
        type: flag.type,
        facilityId: facilityIdByCode.get(flag.facility)!,
        diseaseId: diseaseIdByName.get(flag.disease)!,
        period: flag.period,
        status: flag.status,
        cases: flag.cases ?? null,
        zScore: flag.z ?? null,
        thresholdK: flag.k ?? null,
        raisedAt: wat(LAST_DETECTION_RUN),
      },
    });
    flagIdByLegacyId.set(flag.id, row.id);
  }

  console.log(`Flag audit trail (${FLAG_LOGS.length})…`);
  await prisma.flagLog.createMany({
    data: FLAG_LOGS.map((log) => ({
      flagId: flagIdByLegacyId.get(log.flag)!,
      at: wat(log.at),
      actorId: userIdByName.get(log.actor) ?? null,
      actorName: log.actor,
      fromStatus: log.from,
      toStatus: log.to,
      note: log.note || null,
    })),
  });

  console.log(`Notifications (${NOTIFICATIONS.length})…`);
  await prisma.notification.createMany({
    data: NOTIFICATIONS.map((n) => ({
      at: wat(n.at),
      channel: n.channel,
      recipientId: userIdByName.get(n.recipient) ?? null,
      recipientName: n.recipient,
      scopeState: n.scope.state ?? null,
      scopeLga: n.scope.lga ?? null,
      message: n.message,
      read: n.read,
    })),
  });

  console.log(`Activity log (${ACTIVITY.length})…`);
  await prisma.activityLog.createMany({
    data: ACTIVITY.map((a) => ({
      at: wat(a.at),
      actorId: userIdByName.get(a.actor) ?? null,
      actorName: a.actor,
      stateName: a.state === "—" ? null : a.state,
      kind: a.kind,
      action: a.action,
      detail: a.detail || null,
    })),
  });

  console.log(`Ingestion runs (${INGEST_RUNS.length})…`);
  await prisma.ingestRun.createMany({
    data: INGEST_RUNS.map((r) => ({
      at: wat(r.at),
      status: r.status,
      orgUnits: r.orgUnits,
      dataElements: r.dataElements,
      periods: r.periods,
      records: r.records,
      durationMs: r.durationMs,
      note: r.note || null,
    })),
  });

  console.log(`Reporting completeness (${COMPLETENESS.length})…`);
  await prisma.reportingCompleteness.createMany({
    data: COMPLETENESS.map((c) => ({
      facilityId: facilityIdByCode.get(c.facility)!,
      expected: c.expected,
      received: c.received,
      missed: c.missed,
      silentMonths: c.silentMonths,
      lastPeriod: c.lastPeriod,
      computedAt: wat(LAST_DETECTION_RUN),
    })),
  });

  // The detector's accuracy is measured, not asserted: the sweep is a fresh
  // run of the rule over a generated corpus whose outbreaks are known.
  console.log("Detector evaluation…");
  const results = await runEvaluation(prisma);
  const best = recommendLevel(results);
  console.log(
    `  ${results.length} alert levels; recommends ${best.k.toFixed(2)}× — recall ${best.recall.toFixed(2)}, precision ${best.precision.toFixed(2)}`,
  );

  console.log("Done.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
