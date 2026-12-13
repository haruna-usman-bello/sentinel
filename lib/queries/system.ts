import "server-only";

import {
  ASSUMED_PREVALENCE,
  projectAt,
  type Projection,
  type SweepResult,
} from "@/lib/detector/evaluate";
import {
  DHIS2_ON_FAILURE,
  DHIS2_SCHEDULE,
  dhis2Config,
  dhis2Configured,
  dhis2Url,
} from "@/lib/dhis2/config";
import { SILENCE_HISTORY, reportOwed, type Reading } from "@/lib/detector/core";
import { prisma } from "@/lib/prisma";
import type {
  CompletenessRow,
  DetectorSweepRow,
  DiseaseThreshold,
  IngestRun,
  Scope,
} from "@/lib/types";

import { facilityScope, formatStamp } from "./shared";

/** The alert level in force for each disease, and who set it. */
export async function listThresholds(): Promise<DiseaseThreshold[]> {
  const rows = await prisma.disease.findMany({
    select: { name: true, alertLevelK: true, setAt: true, setBy: { select: { name: true } } },
    orderBy: { name: "asc" },
  });
  return rows.map((d) => ({
    disease: d.name,
    k: d.alertLevelK,
    setBy: d.setBy?.name ?? "—",
    setAt: formatStamp(d.setAt),
  }));
}

export interface MagnitudeBand {
  from: number;
  to: number;
  outbreaks: number;
  caught: number;
}

export interface SweepRow extends DetectorSweepRow {
  scored: number;
  /** Measured on the corpus: a property of the rule, not of any population. */
  recall: number;
  falseAlarmRate: number;
  /** What the rule would do where outbreaks are as common as `prevalence`. */
  projected: Projection;
  bands: MagnitudeBand[];
}

export interface DetectorEvaluation {
  records: number;
  scored: number;
  seeded: number;
  baselineMonths: number;
  corpusSeed: number;
  runAt: string;
  /** The outbreak rate precision and alert volume are projected at. */
  prevalence: number;
  sweep: SweepRow[];
  /** The level the evaluation argues for. */
  recommended: SweepRow;
  /** What each disease is actually set to, and whether that matches. */
  inUse: { disease: string; k: number; matchesRecommendation: boolean }[];
}

/**
 * Every alert level the detector has been measured at, with the one the
 * evaluation recommends and what the system is actually set to. The two are
 * shown together because the interesting case is when they differ.
 */
export async function detectorEvaluation(): Promise<DetectorEvaluation | null> {
  const [rows, diseases] = await Promise.all([
    prisma.detectorSweep.findMany({
      orderBy: { alertLevelK: "asc" },
      include: { bands: { orderBy: { fromMagnitude: "asc" } } },
    }),
    prisma.disease.findMany({ select: { name: true, alertLevelK: true }, orderBy: { name: "asc" } }),
  ]);
  if (!rows.length) return null;

  const sweep: SweepRow[] = rows.map((r) => {
    const measured: SweepResult = {
      k: r.alertLevelK,
      truePositives: r.truePositives,
      falsePositives: r.falsePositives,
      falseNegatives: r.falseNegatives,
      trueNegatives: r.trueNegatives,
      scored: r.scored,
      records: r.records,
      outbreaks: r.seeded,
      precision: 0,
      recall: 0,
      f1: 0,
      f2: 0,
      byMagnitude: [],
    };
    const projected = projectAt(measured, ASSUMED_PREVALENCE);
    return {
      k: r.alertLevelK,
      tp: r.truePositives,
      fp: r.falsePositives,
      fn: r.falseNegatives,
      tn: r.trueNegatives,
      selected: r.recommended,
      scored: r.scored,
      recall: projected.recall,
      falseAlarmRate:
        r.falsePositives + r.trueNegatives
          ? r.falsePositives / (r.falsePositives + r.trueNegatives)
          : 0,
      projected,
      bands: r.bands.map((b) => ({
        from: b.fromMagnitude,
        to: b.toMagnitude,
        outbreaks: b.outbreaks,
        caught: b.caught,
      })),
    };
  });

  const head = rows.find((r) => r.recommended) ?? rows[0];
  const recommended = sweep.find((r) => r.selected) ?? sweep[0];

  return {
    records: head.records,
    scored: head.scored,
    seeded: head.seeded,
    baselineMonths: head.baselineMonths,
    corpusSeed: head.corpusSeed,
    runAt: formatStamp(head.runAt),
    prevalence: ASSUMED_PREVALENCE,
    sweep,
    recommended,
    inUse: diseases.map((d) => ({
      disease: d.name,
      k: d.alertLevelK,
      matchesRecommendation: Math.abs(d.alertLevelK - recommended.k) < 0.001,
    })),
  };
}

export interface CompletenessEntry extends CompletenessRow {
  facilityName: string;
  lga: string;
}

/** Each facility's reporting record in scope, the quietest first. */
export async function listCompleteness(scope: Scope): Promise<CompletenessEntry[]> {
  const facility = facilityScope(scope);
  if (!facility) return [];
  const rows = await prisma.reportingCompleteness.findMany({
    where: { facility },
    include: { facility: { select: { code: true, name: true, lgaName: true } } },
  });
  return rows
    .map((r) => ({
      facility: r.facility.code,
      facilityName: r.facility.name,
      lga: r.facility.lgaName,
      expected: r.expected,
      received: r.received,
      missed: r.missed,
      silentMonths: r.silentMonths,
      lastPeriod: r.lastPeriod,
    }))
    .sort(
      (a, b) =>
        b.silentMonths - a.silentMonths ||
        a.received / a.expected - b.received / b.expected,
    );
}

/** A report a month was owed that did not arrive. */
export interface MissingReport {
  facility: string;
  facilityName: string;
  lga: string;
  state: string;
  disease: string;
  /** The no-report flag the silence raised; null until detection has run on the month. */
  flagId: string | null;
}

export interface MonthReporting {
  period: string;
  /** Reports the month was owed: from facilities that had reported each of the months before. */
  expected: number;
  received: number;
  /** Who is missing, by state, LGA and facility. */
  missing: MissingReport[];
  /** How many different facilities those missing reports come from. */
  facilitiesMissing: number;
}

/**
 * Whether any report arrived in the scope for the month; without one, an all-clear would be false.
 * Only rows with a figure count: ingestion saves a null-count row for each expected pair that sent nothing.
 */
export async function reportsArrived(scope: Scope, period: string): Promise<boolean> {
  const facility = facilityScope(scope);
  if (!facility) return false;
  return (await prisma.caseReport.count({ where: { period, facility, count: { not: null } } })) > 0;
}

/**
 * Which reports a month was owed in the scope, and which arrived. "Owed" is
 * the detector's own rule (see `reportOwed`), so the reports counted missing
 * here are exactly the ones that raise a no-report flag: every screen that
 * talks about missing reports tells the same story.
 */
export async function monthReporting(scope: Scope, period: string): Promise<MonthReporting> {
  const none: MonthReporting = { period, expected: 0, received: 0, missing: [], facilitiesMissing: 0 };
  const facility = facilityScope(scope);
  if (!facility) return none;

  // The months the detector judges by: the ones anything was collected for.
  const months = (
    await prisma.caseReport.findMany({
      distinct: ["period"],
      select: { period: true },
      where: { period: { lte: period } },
      orderBy: { period: "desc" },
      take: SILENCE_HISTORY + 1,
    })
  )
    .map((r) => r.period)
    .reverse();
  if (months[months.length - 1] !== period) return none;

  const [rows, flags] = await Promise.all([
    prisma.caseReport.findMany({
      where: { facility, period: { in: months } },
      select: {
        period: true,
        count: true,
        facility: { select: { code: true, name: true, lgaName: true, stateName: true } },
        disease: { select: { name: true } },
      },
    }),
    prisma.flag.findMany({
      where: { facility, period, type: "non_reporting" },
      select: { id: true, facility: { select: { code: true } }, disease: { select: { name: true } } },
    }),
  ]);

  const series = new Map<string, { row: (typeof rows)[number]; byMonth: Map<string, number | null> }>();
  for (const row of rows) {
    const key = `${row.facility.code}\u0000${row.disease.name}`;
    let entry = series.get(key);
    if (!entry) series.set(key, (entry = { row, byMonth: new Map() }));
    entry.byMonth.set(row.period, row.count);
  }
  const flagFor = new Map(flags.map((f) => [`${f.facility.code}\u0000${f.disease.name}`, f.id]));

  const result: MonthReporting = { ...none };
  for (const [key, { row, byMonth }] of series) {
    const readings: Reading[] = months.map((m) => (byMonth.has(m) ? byMonth.get(m) : undefined));
    const owed = reportOwed(readings);
    if (!owed) continue;
    result.expected++;
    if (owed === "received") {
      result.received++;
      continue;
    }
    result.missing.push({
      facility: row.facility.code,
      facilityName: row.facility.name,
      lga: row.facility.lgaName,
      state: row.facility.stateName,
      disease: row.disease.name,
      flagId: flagFor.get(key) ?? null,
    });
  }
  result.missing.sort(
    (a, b) =>
      a.state.localeCompare(b.state) ||
      a.lga.localeCompare(b.lga) ||
      a.facilityName.localeCompare(b.facilityName) ||
      a.disease.localeCompare(b.disease),
  );
  result.facilitiesMissing = new Set(result.missing.map((m) => m.facility)).size;
  return result;
}

export async function listIngestRuns(limit = 5): Promise<IngestRun[]> {
  const rows = await prisma.ingestRun.findMany({ orderBy: { at: "desc" }, take: limit });
  return rows.map((r) => ({
    at: formatStamp(r.at),
    status: r.status,
    orgUnits: r.orgUnits,
    dataElements: r.dataElements,
    periods: r.periods,
    records: r.records,
    durationMs: r.durationMs,
    note: r.note ?? "",
  }));
}

export interface IngestionOverview {
  /** The endpoint address, or null while no live instance is configured. */
  endpoint: string | null;
  live: boolean;
  /** How the system authenticates, said plainly and without the secret. */
  auth: string;
  /** Facilities mapped to a DHIS2 organisation unit; a pull only covers these. */
  mapped: number;
  facilities: number;
  orgUnits: string;
  dataElements: string;
  schedule: string;
  onFailure: string;
}

/** What the administrator's ingestion screen says about the connection. */
export async function ingestionOverview(): Promise<IngestionOverview> {
  const [facilities, mapped, states, diseases] = await Promise.all([
    prisma.facility.count(),
    prisma.facility.count({ where: { dhis2OrgUnit: { not: null } } }),
    prisma.facility.findMany({ distinct: ["stateName"], select: { stateName: true } }),
    prisma.disease.findMany({ select: { name: true }, orderBy: { name: "asc" } }),
  ]);
  const config = dhis2Config();
  return {
    endpoint: config ? dhis2Url(config, "dataValueSets") : null,
    live: dhis2Configured(),
    auth: config
      ? config.method === "token"
        ? "Personal access token, stored on the server and never shown in the browser"
        : "Username and password, stored on the server and never shown in the browser"
      : "Not configured",
    mapped,
    facilities,
    orgUnits: `${mapped} of ${facilities} facilities mapped to an organisation unit, across ${states.length} state${states.length === 1 ? "" : "s"}`,
    dataElements: `${diseases.map((d) => `${d.name} cases`).join(", ")} (monthly aggregate)`,
    schedule: DHIS2_SCHEDULE,
    onFailure: DHIS2_ON_FAILURE,
  };
}

export interface FacilityMapping {
  id: string;
  code: string;
  name: string;
  lga: string;
  state: string;
  orgUnit: string;
  /** Reporting months held for this facility — 0 means nothing collected yet. */
  months: number;
}

export interface DiseaseMapping {
  id: string;
  name: string;
  dataElement: string;
}

/**
 * What the administrator maps to DHIS2. A pull covers exactly the facilities
 * that carry an organisation unit, so this screen decides the system's reach.
 */
export async function listMappings(): Promise<{
  facilities: FacilityMapping[];
  diseases: DiseaseMapping[];
}> {
  const [facilities, diseases, counts] = await Promise.all([
    prisma.facility.findMany({
      select: { id: true, code: true, name: true, lgaName: true, stateName: true, dhis2OrgUnit: true },
      orderBy: [{ stateName: "asc" }, { lgaName: "asc" }, { code: "asc" }],
    }),
    prisma.disease.findMany({
      select: { id: true, name: true, dhis2DataElement: true },
      orderBy: { name: "asc" },
    }),
    // Distinct months, not rows: a facility reporting two diseases over twenty
    // months has twenty months of record, not forty.
    prisma.caseReport.findMany({
      distinct: ["facilityId", "period"],
      select: { facilityId: true },
    }),
  ]);
  const held = new Map<string, number>();
  for (const row of counts) held.set(row.facilityId, (held.get(row.facilityId) ?? 0) + 1);
  return {
    facilities: facilities.map((f) => ({
      id: f.id,
      code: f.code,
      name: f.name,
      lga: f.lgaName,
      state: f.stateName,
      orgUnit: f.dhis2OrgUnit ?? "",
      months: held.get(f.id) ?? 0,
    })),
    diseases: diseases.map((d) => ({
      id: d.id,
      name: d.name,
      dataElement: d.dhis2DataElement ?? "",
    })),
  };
}
