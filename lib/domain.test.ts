import { describe, expect, it } from "vitest";

import { EVALUATION, FLAGS, NOTIFICATIONS, caseSeries } from "@/lib/data";
import {
  activeFilterCount,
  applyFilters,
  detectorMetrics,
  EMPTY_FILTERS,
  formatLevel,
  inScope,
  isFinding,
  isOpen,
  monthJustEnded,
  monthsBefore,
  monthState,
  movingAverage,
  noReportsYet,
  paginate,
  recipientsFor,
  reportFlags,
  reportSummary,
  scopedNotifications,
  shortDate,
  signalLine,
  stateRollup,
  toCsv,
  visibleFlags,
} from "@/lib/domain";
import { ROLES } from "@/lib/roles";
import type { Flag } from "@/lib/types";

const zariaFlag = FLAGS.find((f) => f.facility === "F01")!; // Zaria LGA, Kaduna
const giwaFlag = FLAGS.find((f) => f.facility === "F03")!; // Giwa LGA, Kaduna
const edoFlag = FLAGS.find((f) => f.facility === "E01")!; // Edo

describe("formatLevel", () => {
  it("shows one decimal unless the level needs two, without a times sign", () => {
    expect(formatLevel(2)).toBe("2.0");
    expect(formatLevel(2.5)).toBe("2.5");
    expect(formatLevel(1.25)).toBe("1.25");
    expect(formatLevel(1.75)).toBe("1.75");
    expect(formatLevel(2.25)).toBe("2.25");
    expect(formatLevel(2.999)).toBe("3.0");
    expect(formatLevel(1.5)).not.toContain("×");
    expect([2, 2.25, 2.5].some((k) => formatLevel(k).includes("×"))).toBe(false);
  });
});

describe("inScope", () => {
  it("lets the national tier see everything", () => {
    expect(inScope(edoFlag, {})).toBe(true);
    expect(inScope(zariaFlag, {})).toBe(true);
  });

  it("limits a state coordinator to their own state", () => {
    expect(inScope(zariaFlag, { state: "Kaduna" })).toBe(true);
    expect(inScope(edoFlag, { state: "Kaduna" })).toBe(false);
  });

  it("limits an LGA role to their own LGA", () => {
    expect(inScope(zariaFlag, { state: "Kaduna", lga: "Zaria" })).toBe(true);
    expect(inScope(giwaFlag, { state: "Kaduna", lga: "Zaria" })).toBe(false);
  });

  it("shows the administrator no case data at all", () => {
    expect(inScope(zariaFlag, { none: true })).toBe(false);
  });
});

describe("visibleFlags", () => {
  it("hides flags raised after the selected reporting period", () => {
    const august = visibleFlags(FLAGS, {}, "2026-08");
    const july = visibleFlags(FLAGS, {}, "2026-07");
    expect(august.length).toBe(FLAGS.length);
    expect(july.every((f) => f.period <= "2026-07")).toBe(true);
    expect(july.length).toBeLessThan(august.length);
  });

  it("applies scope and period together", () => {
    const rows = visibleFlags(FLAGS, { state: "Kaduna", lga: "Zaria" }, "2026-08");
    expect(rows.every((f) => f.lga === "Zaria")).toBe(true);
    expect(rows.length).toBe(4);
  });
});

describe("scopedNotifications", () => {
  it("gives the national tier every dispatch", () => {
    expect(scopedNotifications(NOTIFICATIONS, {}, "national")).toHaveLength(
      NOTIFICATIONS.length,
    );
  });

  it("hides national-only dispatches from a state coordinator", () => {
    const rows = scopedNotifications(NOTIFICATIONS, { state: "Kaduna" }, "state");
    expect(rows.every((n) => n.scope.state === "Kaduna")).toBe(true);
    expect(rows.some((n) => n.scope.state === undefined)).toBe(false);
  });

  it("limits an LGA role to dispatches addressed to that LGA", () => {
    const rows = scopedNotifications(
      NOTIFICATIONS,
      { state: "Kaduna", lga: "Zaria" },
      "supervisor",
    );
    expect(rows.length).toBe(1);
    expect(rows[0].scope.lga).toBe("Zaria");
  });

  it("gives the administrator nothing", () => {
    expect(scopedNotifications(NOTIFICATIONS, { none: true }, "sysadmin")).toEqual([]);
  });
});

describe("recipientsFor", () => {
  it("escalates an officer's confirmation to state, national and the LGA supervisor", () => {
    const out = recipientsFor(zariaFlag, "confirmed", ROLES.officer);
    expect(out).toEqual([
      "Kaduna State Coordinator",
      "NCDC National Coordinator",
      "Zaria LGA Supervisor",
    ]);
  });

  it("does not notify the supervisor about their own decision", () => {
    const out = recipientsFor(zariaFlag, "confirmed", ROLES.supervisor);
    expect(out.some((r) => r.startsWith("Zaria LGA Supervisor"))).toBe(false);
  });

  it("only escalates to national on a confirmation", () => {
    const out = recipientsFor(zariaFlag, "false_alarm", ROLES.officer);
    expect(out.some((r) => r.startsWith("NCDC National"))).toBe(false);
  });

  it("names whoever holds the post, whatever channel reaches them", () => {
    const flag: Flag = {
      ...zariaFlag,
      escalation: { ...zariaFlag.escalation, supervisor: { name: "Acting Supervisor", channel: "email" } },
    };
    expect(recipientsFor(flag, "confirmed", ROLES.officer)).toContain("Acting Supervisor");
  });

  it("broadcasts nothing for opening or closing", () => {
    expect(recipientsFor(zariaFlag, "investigating", ROLES.officer)).toEqual([]);
    expect(recipientsFor(zariaFlag, "closed", ROLES.state)).toEqual([]);
  });

  it("skips a vacant post", () => {
    const flag: Flag = { ...zariaFlag, escalation: { ...zariaFlag.escalation, supervisor: null } };
    const out = recipientsFor(flag, "confirmed", ROLES.officer);
    expect(out.some((r) => r.includes("Supervisor"))).toBe(false);
    expect(out.length).toBe(2);
  });
});

describe("movingAverage", () => {
  it("averages the previous `window` values, not the current one", () => {
    expect(movingAverage([10, 20, 30, 40], 2)).toEqual([null, 10, 15, 25]);
  });

  it("skips gaps rather than treating them as zero", () => {
    expect(movingAverage([10, null, 30, 40], 3)).toEqual([null, 10, 10, 20]);
  });
});

describe("detectorMetrics", () => {
  it("reproduces the reported figures at the 2.0 alert level", () => {
    const m = detectorMetrics(EVALUATION.sweep.find((r) => r.selected)!);
    expect(m.precision).toBeCloseTo(0.673, 3);
    expect(m.recall).toBeCloseTo(0.44, 3);
    expect(m.f1).toBeCloseTo(0.532, 3);
    expect(m.fpr).toBeCloseTo(0.06, 3);
  });

  it("does not divide by zero on an empty sweep", () => {
    expect(detectorMetrics({ k: 1, tp: 0, fp: 0, fn: 0, tn: 0 })).toEqual({
      precision: 0,
      recall: 0,
      f1: 0,
      fpr: 0,
    });
  });
});

describe("caseSeries", () => {
  it("is deterministic for the same facility and disease", () => {
    expect(caseSeries("F01", "Cholera", FLAGS)).toEqual(caseSeries("F01", "Cholera", FLAGS));
  });

  it("uses the flagged count for a flagged month", () => {
    const row = caseSeries("F01", "Cholera", FLAGS).find((r) => r.period === "2026-08");
    expect(row?.count).toBe(41);
  });

  it("records a non-reporting month as null", () => {
    const row = caseSeries("F10", "Measles", FLAGS).find((r) => r.period === "2026-08");
    expect(row?.count).toBeNull();
  });
});


describe("paginate", () => {
  const rows = Array.from({ length: 19 }, (_, i) => i);
  it("slices into pages of eight", () => {
    const page = paginate(rows, 2);
    expect(page.pages).toBe(3);
    expect(page.rows).toEqual([8, 9, 10, 11, 12, 13, 14, 15]);
  });
  it("clamps an out-of-range page", () => {
    expect(paginate(rows, 99).page).toBe(3);
    expect(paginate(rows, 0).page).toBe(1);
    expect(paginate([], 1).pages).toBe(1);
  });
});

describe("applyFilters", () => {
  it("matches a free-text search against facility, code and location", () => {
    expect(applyFilters(FLAGS, EMPTY_FILTERS, "wusasa")).toHaveLength(1);
    expect(applyFilters(FLAGS, EMPTY_FILTERS, "E01")).toHaveLength(1);
    expect(applyFilters(FLAGS, EMPTY_FILTERS, "zzz")).toHaveLength(0);
  });
  it("narrows by disease, status, state and LGA", () => {
    const rows = applyFilters(
      FLAGS,
      { ...EMPTY_FILTERS, disease: "Cholera", state: "Kaduna", lga: "Zaria" },
      "",
    );
    expect(rows.every((f) => f.disease === "Cholera" && f.lga === "Zaria")).toBe(true);
    expect(rows.length).toBe(2);
  });
  it("shows only open flags by default", () => {
    const rows = applyFilters(FLAGS, EMPTY_FILTERS, "");
    expect(EMPTY_FILTERS.status).toBe("open");
    expect(rows.length).toBe(FLAGS.filter(isOpen).length);
    expect(rows.every((f) => f.status === "pending" || f.status === "investigating")).toBe(true);
    expect(rows.length).toBeLessThan(FLAGS.length);
  });
  it("drops confirmed, false alarm and closed flags when open", () => {
    const rows = applyFilters(FLAGS, EMPTY_FILTERS, "");
    for (const s of ["confirmed", "false_alarm", "closed"] as const) {
      expect(FLAGS.some((f) => f.status === s)).toBe(true);
      expect(rows.some((f) => f.status === s)).toBe(false);
    }
  });
  it("combines open with other filters and search", () => {
    const byDisease = applyFilters(FLAGS, { ...EMPTY_FILTERS, disease: "Cholera" }, "");
    expect(byDisease.every((f) => f.disease === "Cholera" && isOpen(f))).toBe(true);
    const all = applyFilters(FLAGS, { ...EMPTY_FILTERS, status: "all", disease: "Cholera" }, "");
    expect(byDisease.length).toBeLessThanOrEqual(all.length);
    expect(applyFilters(FLAGS, EMPTY_FILTERS, "zzz")).toHaveLength(0);
  });
  it("still filters one exact status", () => {
    const rows = applyFilters(FLAGS, { ...EMPTY_FILTERS, status: "confirmed" }, "");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((f) => f.status === "confirmed")).toBe(true);
  });
  it("shows decided flags too for any status", () => {
    expect(applyFilters(FLAGS, { ...EMPTY_FILTERS, status: "all" }, "")).toHaveLength(FLAGS.length);
  });
});

describe("activeFilterCount", () => {
  it("counts filters that differ from the default, so the default counts none", () => {
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...EMPTY_FILTERS, status: "all" })).toBe(1);
    expect(activeFilterCount({ ...EMPTY_FILTERS, state: "Kaduna", lga: "Zaria" })).toBe(2);
  });
});

describe("stateRollup", () => {
  it("counts per state and sorts by open flags", () => {
    const rollup = stateRollup(FLAGS);
    expect(rollup[0].state).toBe("Kaduna");
    expect(rollup[0].total).toBe(11);
    expect(rollup[0].confirmed).toBe(2);
    expect(rollup[0].silent).toBe(3);
    expect(rollup[0].diseases.sort()).toEqual(["Cholera", "Measles"]);
  });
});

describe("toCsv", () => {
  it("leaves plain fields as they are and writes nothing for a missing value", () => {
    expect(toCsv([["statistical", "Zaria General Hospital", 41, null]])).toBe(
      "statistical,Zaria General Hospital,41,",
    );
  });
  it("quotes a field holding a comma, a quote or a line break", () => {
    expect(toCsv([["St. Mary's Hospital, Zaria", 'the "old" clinic', "two\nlines"]])).toBe(
      '"St. Mary\'s Hospital, Zaria","the ""old"" clinic","two\nlines"',
    );
  });

  it("neutralises a text cell a spreadsheet would read as a formula, and leaves numbers alone", () => {
    expect(toCsv([["=SUM(1)", "\tcmd", "+1", "@x", -5]])).toBe("'=SUM(1),'\tcmd,'+1,'@x,-5");
    expect(toCsv([["-2+3", "\rx"]])).toBe("'-2+3,\"'\rx\"");
  });
});

describe("shortDate", () => {
  it("reads a stamp as day and month", () => {
    expect(shortDate("2026-08-05 06:02")).toBe("5 Aug");
    expect(shortDate("2026-12-31 23:59")).toBe("31 Dec");
  });
});

describe("monthJustEnded", () => {
  it("is the month before the current one, as the schedule runs it", () => {
    expect(monthJustEnded(new Date("2026-11-05T05:00:00Z"))).toBe("2026-10");
    expect(monthJustEnded(new Date("2027-01-05T05:00:00Z"))).toBe("2026-12");
  });
  it("turns over at midnight West Africa Time, an hour before UTC", () => {
    // 23:30 UTC on 31 October is already 1 November in Nigeria.
    expect(monthJustEnded(new Date("2026-10-31T23:30:00Z"))).toBe("2026-10");
    expect(monthJustEnded(new Date("2026-10-31T22:30:00Z"))).toBe("2026-09");
  });
});

describe("monthsBefore", () => {
  it("counts back across a year end, oldest first", () => {
    expect(monthsBefore("2026-02", 3)).toEqual(["2025-11", "2025-12", "2026-01"]);
    expect(monthsBefore("2026-08", 6)).toEqual([
      "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07",
    ]);
  });
});

describe("isFinding", () => {
  it("is a log entry that leaves the status where it was", () => {
    expect(isFinding({ from: "investigating", to: "investigating" })).toBe(true);
    expect(isFinding({ from: "pending", to: "investigating" })).toBe(false);
    expect(isFinding({ from: null, to: "pending" })).toBe(false);
  });
});

describe("signalLine", () => {
  const rise = { type: "statistical" as const, cases: 41, period: "2026-08" };
  it("says a rise in plain words, with its usual level when known", () => {
    expect(signalLine({ ...rise, usual: 12.3 })).toBe("41 cases in Aug 2026, usually about 12 a month");
    expect(signalLine(rise)).toBe("41 cases in Aug 2026");
  });
  it("says a silence as a missing report", () => {
    expect(signalLine({ type: "non_reporting", period: "2026-08" })).toBe(
      "No report received for Aug 2026, though it had been reporting regularly.",
    );
  });
});

describe("reportFlags", () => {
  const flag = (id: string, period: string, status: Flag["status"]): Flag => ({ ...zariaFlag, id, period, status });
  const sept = [
    flag("s1", "2026-09", "pending"),
    flag("s2", "2026-09", "false_alarm"),
    flag("s3", "2026-09", "confirmed"),
    flag("s4", "2026-09", "closed"),
  ];
  const earlier = [
    flag("a1", "2026-08", "investigating"),
    flag("a2", "2026-08", "closed"),
    flag("j1", "2026-07", "false_alarm"),
    flag("j2", "2026-07", "pending"),
  ];
  const outbreaks = [
    { flag: sept[2], closedOn: null },
    { flag: sept[3], closedOn: "2026-10-02" },
    { flag: flag("j3", "2026-07", "confirmed"), closedOn: null },
    { flag: flag("m1", "2026-05", "closed"), closedOn: "2026-06-02" },
  ];
  const report = reportFlags([...sept, ...earlier], outbreaks, "2026-09");

  it("keeps all of the month's own flags", () => {
    expect(report.flags.map((f) => f.id)).toEqual(["s1", "s2", "s3", "s4"]);
  });

  it("leaves out closed flags from earlier months", () => {
    const ids = [...report.carried, ...report.outbreaks.map((o) => o.flag)].map((f) => f.id);
    expect(ids).not.toContain("a2");
    expect(ids).not.toContain("j1");
    expect(ids).not.toContain("m1");
  });

  it("carries forward earlier open flags and open outbreaks", () => {
    expect(report.carried.map((f) => f.id)).toEqual(["a1", "j2"]);
    expect(report.outbreaks.map((o) => o.flag.id)).toContain("j3");
  });

  it("still counts an outbreak confirmed for the month and already closed", () => {
    expect(report.outbreaks.map((o) => o.flag.id)).toEqual(["s3", "s4", "j3"]);
  });

  it("an empty month has no flags of its own but still carries earlier open ones", () => {
    const empty = reportFlags(earlier, outbreaks, "2026-10");
    expect(empty.flags).toEqual([]);
    expect(empty.carried.map((f) => f.id)).toEqual(["a1", "j2"]);
    expect(empty.outbreaks.map((o) => o.flag.id)).toEqual(["s3", "j3"]);
  });
});

describe("reportSummary", () => {
  const none = { signals: 0, open: 0, carried: 0, monthOutbreaks: 0, earlierOutbreaks: 0, silent: 0 };
  const say = (counts: Partial<typeof none>) => reportSummary({ ...none, ...counts }, "Kaduna State", "September 2026");

  it("says each clause plainly at zero", () => {
    expect(say({})).toBe(
      "No signal was raised in Kaduna State for September 2026. " +
        "No outbreak was confirmed this month, and no earlier outbreak is still open. " +
        "No facility was flagged for a missing report for September 2026.",
    );
    expect(say({ signals: 3 })).toContain("3 signals were raised in Kaduna State for September 2026, and none is still open.");
  });

  it("says each clause in the singular at one", () => {
    expect(say({ signals: 1, open: 1, carried: 1, monthOutbreaks: 1, earlierOutbreaks: 1, silent: 1 })).toBe(
      "1 signal was raised in Kaduna State for September 2026, and it is still open. " +
        "1 more flag from earlier months is still open. " +
        "1 outbreak was confirmed this month, and 1 earlier outbreak is still open. " +
        "1 facility did not submit an expected report for September 2026.",
    );
    expect(say({ signals: 1 })).toContain("1 signal was raised in Kaduna State for September 2026, and it is no longer open.");
    expect(say({ signals: 5, open: 1 })).toContain("and 1 of them remains open.");
  });

  it("matches the mockup wording for many", () => {
    expect(say({ signals: 18, open: 9, carried: 4, monthOutbreaks: 2, earlierOutbreaks: 3, silent: 7 })).toBe(
      "18 signals were raised in Kaduna State for September 2026, and 9 of them remain open. " +
        "4 more flags from earlier months are still open. " +
        "2 outbreaks were confirmed this month, and 3 earlier outbreaks are still open. " +
        "7 facilities did not submit an expected report for September 2026.",
    );
  });
});

describe("monthState", () => {
  it("gives no all-clear for a month no report arrived for", () => {
    expect(monthState(false, 0)).toBe("none");
  });

  it("tells a month with reports but nothing owed yet from one with reports owed", () => {
    expect(monthState(true, 0)).toBe("not_due");
    expect(monthState(true, 20)).toBe("owed");
  });
});

describe("noReportsYet", () => {
  it("says why there is no all-clear, nationally and for a place", () => {
    expect(noReportsYet("2031-01")).toBe(
      "No reports have arrived for January 2031 yet, so there is nothing to judge.",
    );
    expect(noReportsYet("2031-01", "in Zaria LGA")).toBe(
      "No reports have arrived for January 2031 in Zaria LGA yet, so there is nothing to judge.",
    );
  });
});
