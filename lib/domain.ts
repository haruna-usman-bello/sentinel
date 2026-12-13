import type {
  DetectorSweepRow,
  Escalation,
  Flag,
  FlagLogEntry,
  FlagStatus,
  Notification,
  Role,
  RoleDefinition,
  Scope,
} from "@/lib/types";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "2026-08" → "Aug 2026" */
export function monthLabel(period: string): string {
  return `${MONTHS[Number(period.slice(5)) - 1].slice(0, 3)} ${period.slice(0, 4)}`;
}

/** "2026-08" → "August 2026" */
export function monthLong(period: string): string {
  return `${MONTHS[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}`;
}

/** What a screen says in place of an all-clear when no report arrived for the month. */
export function noReportsYet(period: string, where?: string): string {
  return `No reports have arrived for ${monthLong(period)}${where ? ` ${where}` : ""} yet, so there is nothing to judge.`;
}

/**
 * Where a month stands before any all-clear: no report arrived ("none"), reports
 * arrived but none was owed yet ("not_due"), or some were owed ("owed").
 */
export function monthState(arrived: boolean, expected: number): "none" | "not_due" | "owed" {
  if (!arrived) return "none";
  return expected ? "owed" : "not_due";
}

/** "2026-08" → "Aug 26", for dense axis ticks. */
export function monthTick(period: string): string {
  return `${MONTHS[Number(period.slice(5)) - 1].slice(0, 3)} ${period.slice(2, 4)}`;
}

/** "2026-08-05 06:02" → "5 Aug" */
export function shortDate(stamp: string): string {
  return `${Number(stamp.slice(8, 10))} ${MONTHS[Number(stamp.slice(5, 7)) - 1].slice(0, 3)}`;
}

/** "2026-08-05 06:02" → "5 Aug 2026 at 06:02", for a stamp read on its own. */
export function stampLabel(stamp: string): string {
  const day = `${shortDate(stamp)} ${stamp.slice(0, 4)}`;
  return stamp.length > 10 ? `${day} at ${stamp.slice(11, 16)}` : day;
}

/**
 * An alert level k (or a flag's z) as "2.0", or "1.25" when it needs two places.
 * No "×": the level counts steps of the usual month-to-month variation, not a
 * multiple of the usual cases.
 */
export function formatLevel(k: number): string {
  return k.toFixed(Math.round(k * 100) % 10 === 0 ? 1 : 2);
}

/**
 * The reporting month that has most recently ended, in West Africa Time: on
 * 5 November 2026, "2026-10". Nigeria keeps UTC+1 all year round.
 */
export function monthJustEnded(now: Date = new Date()): string {
  const wat = new Date(now.getTime() + 60 * 60 * 1000);
  const current = `${wat.getUTCFullYear()}-${String(wat.getUTCMonth() + 1).padStart(2, "0")}`;
  return monthsBefore(current, 1)[0];
}

/** The `n` reporting months before `period`, oldest first: ("2026-02", 3) → 2025-11, 2025-12, 2026-01. */
export function monthsBefore(period: string, n: number): string[] {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5)) - 1;
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(year, month - n + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

/**
 * A finding is what an officer records while investigating: a note on the
 * audit trail that leaves the flag where it was. It is stored as a log entry
 * whose status does not move, which no decision ever writes.
 */
export function isFinding(entry: Pick<FlagLogEntry, "from" | "to">): boolean {
  return entry.from !== null && entry.from === entry.to;
}

export function humanStatus(status: FlagStatus): string {
  return status.replace(/_/g, " ");
}

/** A status as the screens name it: the same words as the sections that group flags. */
export const STATUS_LABEL: Record<FlagStatus, string> = {
  pending: "Not opened yet",
  investigating: "Under investigation",
  confirmed: "Confirmed",
  false_alarm: "False alarm",
  closed: "Closed",
};

/** "usually about 12 a month", where the rise's usual level is known. */
export function usualPhrase(flag: Pick<Flag, "usual">): string | null {
  return flag.usual === undefined ? null : `usually about ${Math.round(flag.usual)} a month`;
}

/**
 * A flag's signal in plain words: "41 cases in Aug 2026, usually about 12 a
 * month". The precise figures — how many usual variations it rose by, against
 * which alert level — stay on the flag page, for whoever wants them.
 */
export function signalLine(flag: Pick<Flag, "type" | "cases" | "period" | "usual">): string {
  const month = monthLabel(flag.period);
  if (flag.type === "non_reporting") {
    return `No report received for ${month}, though it had been reporting regularly.`;
  }
  const usual = usualPhrase(flag);
  return usual ? `${flag.cases} cases in ${month}, ${usual}` : `${flag.cases} cases in ${month}`;
}

/** How a decided flag's outcome reads in a sentence. */
export const OUTCOME: Partial<Record<FlagStatus, string>> = {
  confirmed: "Confirmed as an outbreak",
  false_alarm: "Dismissed as a false alarm",
  closed: "Closed",
};

export function isOpen(flag: Flag): boolean {
  return flag.status === "pending" || flag.status === "investigating";
}

/**
 * What the monthly situation report covers: the flags raised for `period`,
 * earlier flags still open (carried forward), and the outbreaks confirmed for
 * the month plus earlier ones still open. `flags` and `outbreaks` may reach back
 * before `period`; nothing after it is expected.
 */
export function reportFlags<O extends { flag: Flag; closedOn: string | null }>(
  flags: Flag[],
  outbreaks: O[],
  period: string,
): { flags: Flag[]; carried: Flag[]; outbreaks: O[] } {
  return {
    flags: flags.filter((f) => f.period === period),
    carried: flags.filter((f) => f.period < period && isOpen(f)),
    // isOpen leaves out confirmed flags, so an open outbreak is confirmed and never closed.
    outbreaks: outbreaks.filter(
      (o) => o.flag.period === period || (o.flag.status === "confirmed" && !o.closedOn),
    ),
  };
}

/** The situation report's summary paragraph, worded for zero, one and many. */
export function reportSummary(
  c: { signals: number; open: number; carried: number; monthOutbreaks: number; earlierOutbreaks: number; silent: number },
  area: string,
  month: string,
): string {
  const open =
    c.signals === 1 ? (c.open ? "it is still open" : "it is no longer open")
    : c.open === 0 ? "none is still open"
    : `${c.open} of them ${c.open === 1 ? "remains" : "remain"} open`;
  const signals =
    c.signals === 0
      ? `No signal was raised in ${area} for ${month}.`
      : `${c.signals} ${c.signals === 1 ? "signal was" : "signals were"} raised in ${area} for ${month}, and ${open}.`;
  const carried =
    c.carried === 0 ? null
    : `${c.carried} more ${c.carried === 1 ? "flag" : "flags"} from earlier months ${c.carried === 1 ? "is" : "are"} still open.`;
  const confirmed =
    c.monthOutbreaks === 0 ? "No outbreak was confirmed"
    : `${c.monthOutbreaks} ${c.monthOutbreaks === 1 ? "outbreak was" : "outbreaks were"} confirmed`;
  const earlier =
    c.earlierOutbreaks === 0 ? "no earlier outbreak is"
    : `${c.earlierOutbreaks} earlier ${c.earlierOutbreaks === 1 ? "outbreak is" : "outbreaks are"}`;
  const silent =
    c.silent === 0
      ? `No facility was flagged for a missing report for ${month}.`
      : `${c.silent} ${c.silent === 1 ? "facility" : "facilities"} did not submit an expected report for ${month}.`;
  return [signals, carried, `${confirmed} this month, and ${earlier} still open.`, silent]
    .filter(Boolean)
    .join(" ");
}

export function inScope(flag: Flag, scope: Scope): boolean {
  if (scope.none) return false;
  if (scope.state && flag.state !== scope.state) return false;
  if (scope.lga && flag.lga !== scope.lga) return false;
  return true;
}

/**
 * The app shows the system as it stood at the selected reporting period:
 * a flag raised after that month is not yet in view.
 */
export function visibleFlags(flags: Flag[], scope: Scope, period: string): Flag[] {
  // "YYYY-MM" orders lexically, so no lookup table is needed.
  return flags.filter((f) => inScope(f, scope) && f.period <= period);
}

export function matchesQuery(flag: Flag, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [flag.facilityName, flag.facility, flag.lga, flag.state, flag.disease, flag.period, flag.status]
    .join(" ")
    .toLowerCase()
    .includes(q);
}

export interface FlagFilters {
  disease: string;
  status: string;
  lga: string;
  state: string;
}

/** The default view: open flags only (status "open"); "all" is Any status, decided ones too. */
export const EMPTY_FILTERS: FlagFilters = {
  disease: "all",
  status: "open",
  lga: "all",
  state: "all",
};

/** Filters set away from the default, so the default view counts none. */
export function activeFilterCount(filters: FlagFilters): number {
  return (Object.keys(EMPTY_FILTERS) as (keyof FlagFilters)[]).filter((k) => filters[k] !== EMPTY_FILTERS[k])
    .length;
}

export function applyFilters(flags: Flag[], filters: FlagFilters, query: string): Flag[] {
  return flags.filter(
    (f) =>
      (filters.disease === "all" || f.disease === filters.disease) &&
      (filters.status === "all" ||
        (filters.status === "open" ? isOpen(f) : f.status === filters.status)) &&
      (filters.lga === "all" || f.lga === filters.lga) &&
      (filters.state === "all" || f.state === filters.state) &&
      matchesQuery(f, query),
  );
}

export const PAGE_SIZE = 8;

export interface Page<T> {
  page: number;
  pages: number;
  rows: T[];
  total: number;
}

export function paginate<T>(rows: T[], requested: number, size = PAGE_SIZE): Page<T> {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(Math.max(1, requested), pages);
  return {
    page,
    pages,
    total: rows.length,
    rows: rows.slice((page - 1) * size, page * size),
  };
}

/** Trailing mean over the previous `window` reported months, skipping gaps. */
export function movingAverage(values: (number | null)[], window: number): (number | null)[] {
  return values.map((_, i) => {
    const slice = values.slice(Math.max(0, i - window), i).filter((v): v is number => v !== null);
    if (!slice.length) return null;
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  });
}

export interface DetectorMetrics {
  precision: number;
  recall: number;
  f1: number;
  fpr: number;
}

export function detectorMetrics(row: DetectorSweepRow): DetectorMetrics {
  const precision = row.tp / (row.tp + row.fp || 1);
  const recall = row.tp / (row.tp + row.fn || 1);
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const fpr = row.fp / (row.fp + row.tn || 1);
  return { precision, recall, f1, fpr };
}

/** Notifications a user is addressed by, resolved the way the dispatcher does. */
export function scopedNotifications(
  notifications: Notification[],
  scope: Scope,
  role: Role,
): Notification[] {
  if (role === "national") return notifications;
  if (scope.none) return [];
  return notifications.filter((n) => {
    if (scope.state && n.scope.state && n.scope.state !== scope.state) return false;
    if (scope.state && !n.scope.state) return false; // national-only dispatches
    if (scope.lga) return n.scope.lga === scope.lga;
    return true;
  });
}

/**
 * Who a status change escalates to, resolved the way the notifier does:
 * only a confirmation or a dismissal is broadcast; the tier above the actor
 * is told, national is told of every confirmed outbreak, and the LGA
 * supervisor is told unless they made the decision themselves.
 */
export function recipientsFor(flag: Flag, to: FlagStatus, role: RoleDefinition): string[] {
  if (to !== "confirmed" && to !== "false_alarm") return [];
  const { supervisor, stateCoordinator, national } = flag.escalation;
  // By name only: an alert falls back to whichever channel is set up, so
  // naming one here would promise a delivery the system may not make.
  const describe = (e: Escalation) => e.name;
  const out: string[] = [];
  if ((role.key === "officer" || role.key === "supervisor") && stateCoordinator) {
    out.push(describe(stateCoordinator));
  }
  if (to === "confirmed" && national) out.push(describe(national));
  if (supervisor && role.key !== "supervisor") out.push(describe(supervisor));
  return out;
}

/** Transitions that are confirmed in a dialog before they are taken. */
export const CONSEQUENTIAL: FlagStatus[] = ["confirmed", "false_alarm", "closed"];

export function isConsequential(status: FlagStatus): boolean {
  return CONSEQUENTIAL.includes(status);
}

export interface StateRollup {
  state: string;
  total: number;
  open: number;
  confirmed: number;
  silent: number;
  diseases: string[];
}

export function stateRollup(flags: Flag[]): StateRollup[] {
  const map = new Map<string, StateRollup & { diseaseSet: Set<string> }>();
  for (const flag of flags) {
    let row = map.get(flag.state);
    if (!row) {
      row = {
        state: flag.state,
        total: 0,
        open: 0,
        confirmed: 0,
        silent: 0,
        diseases: [],
        diseaseSet: new Set(),
      };
      map.set(flag.state, row);
    }
    row.total++;
    if (isOpen(flag)) row.open++;
    if (flag.status === "confirmed") row.confirmed++;
    if (flag.type === "non_reporting") row.silent++;
    row.diseaseSet.add(flag.disease);
  }
  return [...map.values()]
    .map(({ diseaseSet, ...rest }) => ({ ...rest, diseases: [...diseaseSet] }))
    .sort((a, b) => b.open - a.open || b.total - a.total);
}

const STAMP = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Lagos",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "YYYY-MM-DD HH:mm" in West Africa Time, the form every timestamp in the app takes. */
export function formatStamp(date: Date = new Date()): string {
  const part = Object.fromEntries(STAMP.formatToParts(date).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`;
}

export function isHistorical(period: string, current: string): boolean {
  return period !== current;
}

export function initialsOf(name: string): string {
  return name
    .split(" ")
    .filter((w) => /^[A-Z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0])
    .join("");
}

/**
 * Rows as CSV. A field holding a comma, a quote or a line break is quoted, its
 * quotes doubled — facility names come from DHIS2 and may hold any of them.
 * A text cell a spreadsheet would run as a formula gets a leading `'`.
 */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const field = (value: string | number | null | undefined) => {
    let text = value == null ? "" : String(value);
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map((row) => row.map(field).join(",")).join("\n");
}
