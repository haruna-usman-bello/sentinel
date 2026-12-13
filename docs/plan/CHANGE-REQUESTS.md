# Change requests: Sentinel
Raised during the build when the frozen plan turns out wrong. Approved requests bump the plan version and go in its Change log.

| # | Date | Checklist item | What is wrong | Proposed change | Impact | Status (open / approved / rejected) |
|---|---|---|---|---|---|---|
| CR1 | 2026-12-13 | F16 (national part, S21) | `reporting.expected === 0` does not mean "no reports". `monthReporting` also returns expected 0 for a month that has reports but under 3 months of history before it (`reportOwed` needs `SILENCE_HISTORY` = 3). The dev database has 26 reports for each of 2025-01 to 2025-03, so a national user picking January 2025 would read "No reports have arrived for January 2025 yet", which is false. | On national, use the same check as worklist and queue: `reportsArrived(scope, period)` (a `prisma.caseReport.count` with `facilityScope`, added in lib/queries/system.ts for F16). Keep "No reports were due yet for [month]." for months that have reports but nothing owed. | Small: one extra count query on the national page; no UI change. Worklist and queue are built as planned; only national waits. | approved (v1.1) |
