# Build Plan: Sentinel
Kind: FIX
Status: BUILDING v1.3 — 2026-12-13
<!--
Kind: APP (plan-build) or FIX (plan-fix).
Status flow: DRAFT -> FROZEN vX.Y -> BUILDING vX.Y -> DONE vX.Y (PAUSED vX.Y if the user pauses).
Only plan-build / plan-fix set DRAFT and FROZEN; only /play sets BUILDING, PAUSED and DONE.
While Status is BUILDING, a Stop hook (~/.claude/hooks/plan-guard.sh) will not let Claude stop until every
checklist item is ticked with evidence and the Audit line says PASS, unless a change request is open.
-->

The first plan after Sentinel moved onto the plan-first workflow (12 December 2026). The source is [FINDINGS.md](FINDINGS.md), from the plan-fix scan the same day. The design record is [docs/design/DESIGN.md](../design/DESIGN.md).

## Findings in scope
The 21 findings the owner put In. The IDs are FINDINGS.md row IDs.

| ID | Area | Severity | Finding | Item |
|---|---|---|---|---|
| N1 | Security | high | The sign-in lockout is skipped through Better Auth's own `/api/auth/sign-in/email` route, which also allows an unlogged rename and password change | F3 |
| N2 | Security | high | A state coordinator can reset, deactivate or rename another state coordinator in the same state (account takeover) | F4 |
| N3 | Data | high | Unlinking a disease raises a "No report" flag at every facility that ever reported it | F12 |
| N4 | Data | high | The monthly situation report counts every flag up to the month, not the month | F15 |
| N5 | Data | high | An empty system shows an all-clear: "Nothing needs you", "All 36 states have nothing open" | F16 |
| N6 | UX | high | Flags opens on every flag ever raised, not on open ones as the menu count does | F17 |
| N7 | UX | high | "×" means two things: case ratio on flags, variation steps on alert levels | F18 |
| N9 | Ops | high | The DHIS2 screen promises a retry and an alert that do not exist | F19 |
| N12 | Data | medium | "Run pull" re-pulls the newest month held and never moves to a new month | F13 |
| N13 | Security | medium | Anyone can lock an account out, and an administrator's password reset does not lift the lock | F5 |
| N14 | Security | medium | DHIS2 responses are not checked with Zod, and negative counts are accepted | F6 |
| N15 | Security | medium | Server actions take browser input without Zod (facility import, account and notification IDs) | F7 |
| N16 | Security | medium | No security headers; X-Powered-By is sent | F8 |
| N17 | Data | medium | Two people deciding the same flag at once both succeed | F14 |
| N18 | Data loss | medium | The seed wipes every table and has no guard against a production database | F1 |
| N19 | Tests | medium | The DB tests have no reset, so they fail once local data drifts; 1 fails today | F2 |
| N20 | Tests | medium | Account, mapping, import, refresh and alert-level actions have no denied-role tests | F11 |
| N21 | UX | medium | Reset password and Deactivate act on one click | F20 |
| N30 | Security | low | Cron secret compared with `!==`, months like 13 accepted; env vars not checked, DHIS2 URL may be http; CSV formula injection | F9 |
| N31 | Privacy | low | State coordinators see auth events with no state, including other people's IPs | F10 |
| N32 | Code | low | About 60 lines of dead code, and tests that test copies of the scope rules | F21 |
| N33 (part) | Security | medium | The current-password checks in phone change (`verifyPassword`) and password change (`changePassword`) have no attempt limit, so a stolen session can guess the password, then change it. Moved In by the improvement round (S1) | F3 |

## Out of scope
Later (they stay in FINDINGS.md; raise them in the next plan-fix):
- N8: monthly-job timing. First read the live ingest_run durationMs.
- N22: server-side paging and the activity-log index.
- N24: concurrent pulls.
- N25: closing a "No report" flag after a late report.
- N26: import maxDuration.
- N27: `after()` for alert sends.
- N29: 12 medium UX items.
- N33: lesser security hardening, except the password-check limit, which is In.
- N13b: anyone can still lock an account by typing wrong passwords for its email. F5 only makes an administrator's reset lift the lock. Counting per IP needs a trusted client IP on Vercel, which is not confirmed (improvement round S4).
- N34: 13 low UX items.
- N35: SMS leftovers and "36 states".

Won't fix:
- N10: first-pull backfill. The live site already holds January to September.
- N11: alert delivery. Resend is the owner's later config step.
- N23: sysadmin account powers. Administering accounts is the sysadmin's job.
- N28: the default alert level. It is a setting, not a bug.

Not in this plan:
- docs/figures and docs/report stay untouched.
- Merge and deploy stay with the owner.
- Owner steps outside the code (rotate CRON_SECRET, remove ADMIN_PASSWORD from the local .env) are listed in FINDINGS.md.

## Fix approach
Smallest change that fully fixes each finding. Reuse what exists. No new dependency, no new component.

- **F1 (N18).** One guard function, `isLocalDatabaseUrl(url)` in `lib/db-guard.ts`:
  - It parses with `new URL()` and accepts only an exact hostname of `localhost`, `127.0.0.1` or `[::1]`, so `localhost.evil.com` fails.
  - It refuses any `host` or `hostaddr` query parameter, which node-postgres would use in place of the hostname.
  - `prisma/seed.ts` checks both `DATABASE_URL` and `DIRECT_URL` (when set) with the guard, unless `SEED_ALLOW_REMOTE=1` is set in the shell. `SEED_ALLOW_REMOTE` is never written to .env.
  - It exits non-zero with a plain message.
- **F2 (N19).** A separate local test database:
  - The URL is `TEST_DATABASE_URL`, or by default the DATABASE_URL with the database name plus `_test`.
  - A Vitest `globalSetup` (`lib/test/global-setup.ts`) refuses the URL unless the F1 guard passes and the database name ends in `_test`.
  - It then runs `prisma migrate deploy` and `prisma db seed` as two child processes, with `DATABASE_URL` and `DIRECT_URL` both set to the test URL. The config file is `prisma7.config.ts`, which reads `DIRECT_URL ?? DATABASE_URL`.
  - No `migrate reset`. Prisma 7 no longer seeds on reset, and its CLI refuses destructive commands under Claude Code. The seed already clears every table.
  - The globalSetup creates the `_test` database when it is missing (`createdb`, or `CREATE DATABASE` over the guarded URL).
  - `vitest.db.config.mts` also sets `test.env` `DATABASE_URL` and `DIRECT_URL` to the test URL, so the workers use it.
  - The developer's own local database is never touched by tests again.
  - `.env.example` gets `TEST_DATABASE_URL` (name only).
- **F3 (N1, N33 part).**
  - Delete `app/api/auth/[...all]/route.ts`. Every auth call is server-side `auth.api.*` with `nextCookies()`, and the researcher confirmed from the better-auth 1.7 docs and source that this needs no mounted handler. `/api/auth/*` then returns 404.
  - Note: Better Auth's own origin check and rate limit only ran on that route. Next's server-action origin check and Sentinel's lockout remain.
  - Close the check-then-sign-in race. `openSession` writes the "Sign-in failed" row before calling `signInEmail`, and deletes that row when sign-in succeeds. Parallel attempts then count at once.
  - Wrong current passwords in `updateOwnPhoneAction` (`verifyPassword`) and the password change (`changePassword`) are recorded with `recordFailedSignIn` and checked with `signInLockout` first, so they share the 5-in-15-minutes limit.
- **F4 (N2).** `accountScope` for the state role returns `{ stateName, role: { in: ["officer", "supervisor"] } }`.
  - Rename, reset and deactivate go through `administered()`, so this one change covers them.
  - `createAccountAction` has its own role check and already refuses a state-level account, so it needs no change.
  - Side effect the owner accepted on 2026-12-12: a state coordinator's Accounts list no longer shows their own row. They manage themselves in My account.
- **F5 (N13).** `signInLockout(email)` counts failures since the later of: the window start, and the credential account's `updatedAt` (changed by any password reset or change). An administrator's reset then lifts the lock, as the message promises. Per-IP counting is not added (N13b, Later).
- **F6 (N14).** Loose Zod schemas in `lib/dhis2/client.ts` for the dataValueSets and organisationUnits responses, parsed where the casts are now.
  - They check the shape (arrays, string IDs) and allow unknown fields, so one odd value never fails the whole pull.
  - A wrong shape throws a `Dhis2Error`.
  - Negative counts: one line at lib/dhis2/ingest.ts:133, `if (!(count >= 0)) continue`.
- **F7 (N15).** Zod schemas for the inputs of `importFacilitiesAction` (rows, lgas, levels), `previewFacilityImportAction` (levels), the account actions taking an ID (`z.string().min(1).max(64)`), and `markNotificationReadAction`. Each action parses before doing anything else and returns "Check the form." on failure. Rebuilding the import plan on the server is not done: the caller is the sysadmin only.
- **F8 (N16).** `next.config.ts`:
  - `poweredByHeader: false`
  - `headers()` for all routes: `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`
  - No full script CSP: Next inline scripts would need nonces, which is more than this fix needs.
  - Check the current Next 16 `headers()` docs in node_modules/next/dist/docs/.
- **F9 (N30).**
  - The cron route hashes both secrets with SHA-256 and compares the hashes with `crypto.timingSafeEqual`.
  - The period must be a real month (01–12) and not in the future.
  - `lib/dhis2/config.ts` and `lib/alerts/config.ts` read their env vars with Zod `safeParse`, so a bad value shows as "not configured" and never crashes the DHIS2 screen (`lib/queries/system.ts:321`).
  - `liveTransport` refuses an http DHIS2_BASE_URL with a `Dhis2Error`, unless the hostname is exactly `localhost`, `127.0.0.1` or `[::1]` (the F1 hostname check).
  - `toCsv` prefixes `'` to a string cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return. Numbers are left alone.
- **F10 (N31).** `activityScope` for the state role shows only rows whose `stateName` is that state. The `stateName: null` branch is dropped, which also hides sysadmin account rows from other states.
- **F11 (N20).** DB tests that call each protected action as a role that may not, and expect a refusal with nothing changed:
  - account actions (create, update, toggle, reset): as officer, supervisor and national; and as a state coordinator against another state coordinator, which is the F4 case. The seed has one Kaduna coordinator (lib/data.ts:138), so the test creates the peer itself.
  - mapping actions: as state
  - import actions: as state
  - `requestRefreshAction`: as officer and supervisor
  - `setAlertLevelAction`: as state and sysadmin
- **F12 (N3).** In `runIngestion`, the `reporting` query adds `diseaseId: { in: diseases.map(d => d.id) }`.
- **F13 (N12).** Fixed once, in `runIngestion`: `const period = options.period ?? (transport ? monthJustEnded() : await latestPeriod())`.
  - With DHIS2 connected, both the button and a cron without a period pull the month just ended.
  - Without DHIS2, the button re-runs detection on the newest month held, as today, never on an empty month.
  - `requestRefreshAction` is unchanged.
- **F14 (N17).** `transitionFlagAction` uses an interactive `prisma.$transaction(async (tx) => …)`, replacing the array form at lib/actions/flags.ts:68.
  - Inside it, `tx.flag.updateMany({ where: { id, status: from } })` runs first.
  - If `count === 0`, it returns "Someone else decided this flag a moment ago. Reload to see their decision." and writes no log or activity row.
- **F15 (N4).** As the approved mockup `situation-report.html` shows:
  - A pure function `reportFlags(flags, outbreaks, period)` in lib/domain.ts does the filtering, so it can be unit-tested. The export page calls it.
  - The report covers the flags raised for the chosen month, plus flags from earlier months still open: `isOpen` (not opened yet, or under investigation).
  - Outbreaks are filtered in JS from `confirmedOutbreaks` (which filters only `lte`, lib/queries/flags.ts:251): those whose flag is for the month, plus earlier ones still open. An open outbreak has status `confirmed` and no `closedOn`. `isOpen` excludes confirmed flags (lib/domain.ts:112).
  - The summary sentence, the table note and the section 3 title are reworded as in the mockup.
  - The CSV holds the same rows.
  - The `listFlags` used by Flags is not changed.
  - The report's 4 section headings become `<h2>` (they are `<h3>` under the page `<h1>` today, which skips a level for screen readers).
- **F16 (N5).** Before showing an all-clear, the screens check whether any data exists for the month. Without data they say: "No reports have arrived for [month] yet, so there is nothing to judge." Wording only; no mockup (owner's decision, Change log).
  - National uses the same `reportsArrived(scope, period)` count as worklist and queue (CR1). `reporting.expected === 0` alone is not used: it is also 0 for months that have reports but under 3 months of history. Such a month says: "No reports were due yet for [month]."
  - Worklist and queue use `prisma.caseReport.count({ where: { period, facility: facilityScope(scope) } })`.
  - Worklist and queue, now: "Nothing needs you [where] right now." Then, when no reports exist: "No reports have arrived for [month] [where] yet, so there is nothing to judge."
  - National, now: "All 36 states and the FCT have nothing open and no missing reports for [month]." Then: "No reports have arrived for [month] yet, so there is nothing to judge."
- **F17 (N6).** As the approved mockup `flags.html` shows:
  - The Status filter gains a first option, "Open (to open or under investigation)" (value `"open"`, handled in `applyFilters`), which becomes the default in `EMPTY_FILTERS`.
  - The existing `"all"` value stays, relabelled "Any status, decided ones too".
  - Active filters are counted against `EMPTY_FILTERS` (all-flags.tsx:34), not against `"all"`, so the default keeps the filter bar closed.
  - The count line reads "N open flags" by default and "N flags" for Any status.
  - The empty state reads: "No open flags for [month]. Choose ‘Any status’ in Filter to see decided ones."
  - A drill-down query param still opens the filters as today, and a drill-down (a `state` or `lga` param) starts on "Any status, decided ones too", so a state with only a confirmed outbreak is not an empty list (CR3). A plain visit still opens on open flags.
- **F18 (N7).** Wording only; no mockup (owner's decision).
  - One `formatLevel(k)` in lib/domain.ts returns "2.0" (one decimal unless the level needs two, so 1.25 stays "1.25"; no "×"; CR2). It replaces the two local `level()` helpers (thresholds/alert-levels.tsx:18, detector/page.tsx:46) and every other place a level is shown:
    - flags/[id]/page.tsx:263 and :265 ("2.00 × the usual month-to-month variation" becomes "2.0 steps of the usual month-to-month variation"; the alert level line becomes "2.0 for [disease]")
    - detector-chart.tsx:49, :54 and :67
    - lib/actions/system.ts:94 and :102 (activity detail and toast)
  - The Alert levels lead gains: "It is not a multiple of the usual cases."
  - "× usual" stays only on case ratios.
- **F19 (N9).** Wording only; no mockup (owner's decision).
  - `DHIS2_ON_FAILURE` now: "One automatic retry after 15 minutes, then an alert to the national coordinator".
  - Then: "No automatic retry. The DHIS2 screen shows the failure; run the pull again by hand."
- **F20 (N21).** As the approved mockup `account-confirm.html` shows:
  - Reset password and Deactivate each open the house `AlertDialog` (components/ui/alert-dialog.tsx), which names what happens.
  - Reactivate and Save changes stay one click.
- **F21 (N32).** Delete `DHIS2_CONNECTION`, `CURRENT_PERIOD` (lib/data.ts), `countFacilities` (lib/queries/facilities.ts), `inScope`, `visibleFlags` and `scopedNotifications` (lib/domain.ts), their test blocks in lib/domain.test.ts, and the stray comment above `countOpenFlags`.
  - Fix the comment at lib/queries/notifications.ts:13 that refers to the deleted code.
  - Add tests for `facilityScope` and `notificationScope` covering officer, state and national, so the scope rules stay tested. They import server-only modules, so they go in a `.db.test.ts` file under the DB config, which mocks those.

### What later items need from earlier ones
- F2 (test database) comes before every item with a DB test. F1's guard is what lets F2 run `migrate reset` safely.
- F11's denied-role test for a state coordinator against a peer needs F4 in place. It creates the peer coordinator inside the test; the seed is not changed.
- F3's password-check limit reuses F5's `signInLockout`. F3 comes first and works on today's rule, then F5 changes only the counting window.
- F9's http check in `liveTransport` reuses F1's exact-hostname check from `lib/db-guard.ts`.
- F18's `formatLevel` lives in lib/domain.ts, next to F15's `reportFlags`. The two do not touch each other.
- F7's parse failure message "Check the form." matches the existing `fieldErrors` pattern, and F11's tests rely on it.
- F15 and F17 both read flags with their status. F15 changes only the export page's own filtering, so F17 does not depend on it.
- F16 needs a "reports exist for scope and month" check: `reportsArrived(scope, period)`, a `prisma.caseReport.count` with `facilityScope(scope)`, on worklist, queue and national (CR1, v1.1).
- F21 deletes `inScope`, `visibleFlags` and `scopedNotifications`. No F item uses them.

## Test plan
Proof is a named test that ran and passed. Each bug fix starts with a test that fails before the fix. Run unit and DB tests per item; run the full suites once at the end (F22).

| Item | Test | Fails before the fix? |
|---|---|---|
| F1 | lib/db-guard.test.ts: refuses `db.example.com`, `localhost.evil.com` and `localhost/db?host=prod`; allows `localhost`, `127.0.0.1` and `[::1]` | yes |
| F2 | `npm run test:db` passes twice in a row, including the F10 2026-08 test that fails today; the developer database's row counts are the same before and after; the guard refuses a name without `_test` (unit test) | yes |
| F3 | Unit test that `app/api/auth` has no route file. Manual: `curl -X POST localhost:3000/api/auth/sign-in/email` returns 404. sign-in-throttle.db.test.ts: 6 parallel wrong sign-ins leave the 6th locked; a successful sign-in leaves no "Sign-in failed" row; 5 wrong current passwords in phone change lock further attempts. One browser sign-in and sign-out still work. | yes |
| F4 | accounts.db.test.ts: a state coordinator cannot reset, deactivate or rename a peer state coordinator ("not yours to manage"); can still manage an officer in their state | yes |
| F5 | sign-in-throttle.db.test.ts: 5 failures lock; a password reset after them unlocks; failures after the reset count again | yes |
| F6 | client.test.ts: a malformed response is refused with a Dhis2Error, and an unknown extra field is accepted; ingest.db.test.ts: a negative count is skipped | yes |
| F7 | DB tests: an object or an over-long string as an account ID, a malformed import row, and a bad notification ID are each refused with nothing written | yes |
| F8 | Unit test of `next.config.ts` `headers()` output and `poweredByHeader`; manual: `curl -I localhost:3000/sign-in` shows the headers | yes |
| F9 | route.db.test.ts: wrong-length and wrong secrets give 401, `2026-13` and next month give 400; config tests: a bad env value reads as not configured without throwing; `liveTransport` refuses an http URL, allows `http://localhost`; domain.test.ts: `=SUM(1)` and a tab-led string get `'`, the number -5 does not | yes |
| F10 | activity.db.test.ts: a state coordinator does not see a failed sign-in for an unknown email or a national sign-in; sees their own state's rows | yes |
| F11 | One denied-role DB test per protected action listed in F11 | new coverage |
| F12 | ingest.db.test.ts: unlink a disease, pull, expect no new reports or flags for it | yes |
| F13 | ingest.db.test.ts: `runIngestion({ transport: fixtureTransport })` with no period asks the transport for `monthJustEnded()`; with no transport, detection runs on the newest month held | yes |
| F14 | flags.db.test.ts: `vi.spyOn(prisma.flag, "findFirst")` hands the action a stale flag whose status has already moved on; the action refuses and writes no log row | yes |
| F15 | domain.test.ts, `reportFlags`: closed flags from earlier months are left out; earlier open flags and open outbreaks are kept as carried forward; the month's own flags are all kept | yes |
| F16 | Unit or DB test of the "no reports for month" check; browser: with no reports, the worklist shows the new sentence | yes |
| F17 | Unit test of `applyFilters` with status "open" (default) and "any"; browser at 390px and 1280px against flags.html | yes |
| F18 | domain.test.ts: `formatLevel(2)` is "2.0" | yes |
| F19 | None: one sentence changes. Checked in the F22 walk on the DHIS2 screen | — |
| F20 | Browser: Reset password and Deactivate each open a confirmation, and Cancel changes nothing; at 390px and 1280px against account-confirm.html | yes |
| F21 | typecheck and lint pass; the new `facilityScope` and `notificationScope` tests (`lib/queries/scope.db.test.ts`) pass | new coverage |
| F22 | `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db`, then one timed walk as officer, state and national against these fixes | — |

Deploy notes:
- No migration changes saved data. F2 only creates and resets a separate local test database.
- To roll back, revert the merge commit and redeploy the previous Vercel build.
- The F8 headers can be checked on the preview deployment before merge.

## Screens and mockups
| Screen | Mockup file | First view shows | Appears later (how) | States covered | Reviews passed | Decision |
|---|---|---|---|---|---|---|
| Flags (F17) | mockups/flags.html | Open flags only, "N open flags" | Decided flags: Filter, then Status "Any status" | default, any status, empty, 390px, 1280px | ux-heuristics, progressive disclosure, a11y (labelled select) | Approved by owner 2026-12-12 |
| Situation report (F15) | mockups/situation-report.html | The month's counts; earlier open flags named "carried forward" | — | with data, 390px, 1280px | ux-heuristics, plain words | Approved by owner 2026-12-12 |
| Accounts, Manage account (F20) | mockups/account-confirm.html | Unchanged dialog | Confirmation on Reset password or Deactivate | confirm, cancel, Escape, 390px, 1280px | design-everyday-things (constraint before loss), a11y (alertdialog, focus) | Approved by owner 2026-12-12 |
| Worklist, queue, national (F16) | no mockup: wording only | — | — | — | — | Owner said no mockup (Change log) |
| Alert levels, Detector accuracy (F18) | no mockup: wording only | — | — | — | — | Owner said no mockup (Change log) |
| DHIS2 setup (F19) | no mockup: wording only | — | — | — | — | Owner said no mockup (Change log) |

## Access check
| Access | How checked | Result | Date |
|---|---|---|---|
| Local Postgres (DATABASE_URL, localhost) | `select 1`-style query; role may create databases (needed for F2) | pass | 2026-12-12 |
| Git and GitHub | remote is github.com/haruna-usman-bello/sentinel; `gh auth status` signed in | pass | 2026-12-12 |
| Current docs (Context7) | resolved Better Auth library ID | pass | 2026-12-12 |
| Next.js docs | node_modules/next/dist/docs present (16.4.6) | pass | 2026-12-12 |
| Vercel and DHIS2 | not needed: no deploy and no live pull in this plan | n/a | 2026-12-12 |

## Open questions
None.

## Improvement round
Suggestions from researcher, reviewer and security-checker on the plan, before freeze. Every row must be Accepted or Rejected to freeze.
| # | Suggestion | From | Decision (Accepted / Rejected) | Reason / where it went in the plan |
|---|---|---|---|---|
| S1 | F2: prisma7.config.ts uses `DIRECT_URL ?? DATABASE_URL`, so a reset could hit the wrong database; set both, require a `_test` name | security-checker (critical) | Accepted | Checked in prisma7.config.ts. F2 |
| S2 | F3: check-then-sign-in race lets parallel guesses past the limit; write the failure first, delete on success | security-checker | Accepted | Checked in lib/session-actions.ts. F3 |
| S3 | Move N33's password-check limit In (`verifyPassword`, `changePassword`) | security-checker | Accepted | Small; same lockout. F3, scope table |
| S4 | F5 leaves "anyone can lock an account" open; say so or count per IP | security-checker | Accepted as a note | Per-IP needs a trusted IP on Vercel, unconfirmed. Out of scope N13b |
| S5 | Host check: exact `new URL().hostname`, refuse `host`/`hostaddr` params, allow `[::1]`; never store SEED_ALLOW_REMOTE in .env | security-checker | Accepted | F1, F9 |
| S6 | CSV: also tab and carriage return, strings only; hash secrets before `timingSafeEqual` | security-checker | Accepted | F9 |
| S7 | F10: drop the `stateName: null` branch entirely for the state role | security-checker | Accepted | F10 |
| S8 | F3 needs no route (confirmed from better-auth 1.7 docs and source); note that its origin check and rate limit stop applying | researcher | Accepted | F3 note |
| S9 | F8 headers confirmed safe; use `source: "/:path*"` | researcher | Accepted | F8 as written |
| S10 | F2: Prisma 7 `migrate reset` no longer seeds | researcher, reviewer | Accepted | F2 uses `migrate deploy` then `db seed` |
| S11 | F2: Prisma's CLI refuses destructive commands under Claude Code (`PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`) | reviewer | Accepted | Checked in node_modules/prisma/build/cli.js. No `migrate reset`; the seed clears the tables |
| S12 | F14: array `$transaction` cannot skip the log rows; use interactive `tx`; make the test deterministic with a stale `findFirst` | researcher, reviewer | Accepted | F14, test plan |
| S13 | F13: fix in `runIngestion`, not the action; keep the newest month when DHIS2 is not connected | reviewer | Accepted | F13 |
| S14 | F18 misses `×` in flags/[id]/page.tsx, detector-chart.tsx and actions/system.ts; one `formatLevel`; drop the grep test and the F19 constant test | reviewer | Accepted | Checked by grep. F18, F19 |
| S15 | F4/F11: the seed has one Kaduna coordinator; create the peer in the test. `listAccounts` will hide the coordinator's own row | reviewer | Accepted | F4, F11; owner accepted the side effect |
| S16 | F15: filter outbreaks in JS (query is `lte` only); open outbreak = `confirmed`, not `isOpen`; export a pure function | reviewer | Accepted | F15 `reportFlags` |
| S17 | F21: scope tests need the DB config's mocks; fix notifications.ts:13 comment | reviewer | Accepted | F21 |
| S18 | F17: count active filters against `EMPTY_FILTERS`; keep `"all"` as Any status, `"open"` default | reviewer | Accepted | F17 |
| S19 | F6: keep Zod loose; skip negatives with one line in ingest.ts | reviewer | Accepted | F6 |
| S20 | F9: `safeParse` in config so the DHIS2 screen never crashes; refuse http in `liveTransport`; leave numbers alone in CSV | reviewer | Accepted | F9 |
| S21 | F16 national: reuse `reporting.expected === 0` | reviewer | Accepted, then replaced by CR1 (v1.1) | F16 |

## Build Checklist
One deliverable per item, in build order: data-loss and test footing first, then security, then data bugs, then UX, then cleanup.
Ticked form (filled by /play): `- [x] F1. ... — evidence: <files changed>; <test name> passed`
- [x] F1. Seed refuses a non-local database (N18) — done when: `lib/db-guard.ts` exists and the seed exits non-zero on a non-local DATABASE_URL or DIRECT_URL unless SEED_ALLOW_REMOTE=1 — test: lib/db-guard.test.ts — evidence: rebuilt 2026-12-13 after the finish-stage code review; first build in git history; lib/db-guard.ts `seedRefusal(env, parsed)` (a .env that defines SEED_ALLOW_REMOTE, in any case, is refused whatever the environment says; DOTENV_PATH or DOTENV_CONFIG_PATH set is refused; otherwise SEED_ALLOW_REMOTE=1 from the shell, or local DATABASE_URL and DIRECT_URL, pass); prisma/seed.ts runs `config()` before any env read (SEED_PASSWORD now read after it) and checks the real ./.env read with `parse(readFileSync(...))`; lib/db-guard.test.ts 33/33 (14 new `seedRefusal` tests, all failed before the fix, including env and .env both holding the flag, as under `prisma db seed`); seed run from a scratch directory: flag in .env and shell with a remote URL exits 1 before connecting, DOTENV_PATH in .env exits 1, flag only in the shell with a local unused port passes the guard then fails to connect; typecheck and lint clean; reviewer PASS, tester PASS, security-checker FAIL (DOTENV_PATH bypass) then PASS after the fix
- [x] F2. Separate, freshly seeded test database for DB tests (N19) — done when: test:db runs on `<db>_test` via `migrate deploy` and `db seed`, refuses a non-local or non-`_test` URL, leaves the developer database unchanged, and passes twice in a row — test: test:db twice; guard unit test — evidence: lib/test/global-setup.ts, lib/test/global-setup.test.ts, vitest.db.config.mts, .env.example; global-setup unit tests 7/7 passed (non-local, no `_test`, `_test` not at the end, the developer database itself refused); test:db 40/40 on sentinel_test four times (builder twice, tester once, after fixes once), including "refuses a finding on a flag nobody has opened yet", which failed before; developer database row counts unchanged (flag 17, flag_log 17, activity_log 137, user 15); npm test 175/175; reviewer PASS, security-checker PASS after fixes (DOTENV_OVERRIDE forced off in the child processes)
- [x] F3. Remove Better Auth's HTTP route; close the lockout race; limit current-password checks (N1, N33 part) — done when: app/api/auth/[...all]/route.ts is gone, `/api/auth/sign-in/email` gives 404, the failure row is written before sign-in, and phone and password changes share the lockout — test: route-absent test; sign-in-throttle.db.test.ts cases; sign-in browser check — evidence: app/api/auth/[...all]/route.ts deleted; lib/sign-in-throttle.ts (per-address `pg_advisory_xact_lock` around the lockout check and failure-row write), lib/session-actions.ts, lib/actions/accounts.ts, lib/validation.ts (new password max 128); lib/auth-route.test.ts 1/1; sign-in-throttle.db.test.ts 12/12 (6 parallel wrong sign-ins leave exactly 5 rows and a locked address; success and a deactivated account leave no row; a locked attempt does not extend the lock; phone change and password change share the lock; an over-long new password records nothing), failed before the change; manual: POST localhost:3000/api/auth/sign-in/email gave 404; browser sign-in as officer.zaria reached /worklist and sign-out returned to /sign-in; npm test 176/176, typecheck and lint pass; reviewer PASS, security-checker PASS, tester PASS
- [x] F4. State coordinators administer only officers and supervisors (N2) — done when: accountScope filters role for state — test: accounts.db.test.ts peer cases — evidence: lib/queries/accounts.ts; lib/actions/accounts.db.test.ts 7/7 ("cannot reset / deactivate / rename a peer coordinator", "can still reset an officer in their state", "lists no state-role account", plus a Kano officer refused and absent from the list); 4 of the first 5 failed before the change; npm test 176/176, typecheck and lint pass; reviewer PASS, security-checker PASS, tester PASS
- [x] F5. A password reset lifts the sign-in lock (N13) — done when: failures before the credential's updatedAt are not counted — test: sign-in-throttle.db.test.ts reset case — evidence: lib/sign-in-throttle.ts (window starts at the later of 15 minutes ago and the credential account's updatedAt), lib/sign-in-throttle.db.test.ts 14/14 ("an administrator's password reset > lifts the lock, and failures after the reset lock the address again", which failed before the change; "a self-service password change" also restarts the count); npm test 176/176, typecheck and lint pass; reviewer PASS, security-checker PASS (only an administrator's reset, the account owner's password change, or the operator's seed and bootstrap scripts can move updatedAt), tester PASS
- [x] F6. Zod on DHIS2 responses (N14) — done when: dataValueSets and organisationUnits responses are parsed; negative counts skipped — test: client.test.ts — evidence: rebuilt 2026-12-13 after the finish-stage code review; first build in git history; lib/dhis2/ingest.ts keeps a whole number with an all-zero fraction (`/^\d+(\.0+)?$/`), so "12.0" counts as 12; "3.9", "12abc", null, negative and too-large values are still skipped and sums stay capped; lib/dhis2/ingest.db.test.ts "keeps a whole number written as 12.0 and skips a value that is not a whole number, is missing, or is too large to store" (failed before the fix: expected 20 to be 32); ingest.db.test.ts 11/11, client.test.ts 12/12; typecheck and lint clean; reviewer PASS, security-checker PASS, tester PASS
- [x] F7. Zod on every server-action input (N15) — done when: import, preview, account-ID and notification actions parse first — test: DB tests with bad input — evidence: lib/validation.ts (recordIdSchema max 64 for account, notification, flag, facility and disease IDs; strict import row, LGA and level schemas; names up to 230, DHIS2's limit; password fields max 128), lib/actions/{shared,facilities,accounts,notifications}.ts, lib/session-actions.ts; new lib/actions/facilities.db.test.ts and notifications.db.test.ts, plus cases in accounts.db.test.ts and flags.db.test.ts: 29/29 passed (object and 65-character IDs refused with nothing changed; malformed import rows refused with nothing written; renamed and remapped rows built by the preview accepted); all 9 first tests failed before the change; npm test 182/182, typecheck and lint pass; reviewer FAIL then fixed (strict `existing` schema refused re-imports), security-checker PASS after fixes, tester PASS. Tests were run at a load average of about 70 from other sessions
- [x] F8. Security headers (N16) — done when: the four headers are sent and X-Powered-By is not — test: config unit test; curl -I — evidence: next.config.ts (poweredByHeader false; headers() for `/:path*`); lib/next-config.test.ts 3/3 (the four headers, poweredByHeader false, and the rule matching `/`, `/sign-in`, `/api/...` and nested paths), failed before the change; `curl -sI localhost:3000/sign-in` gave 200 with X-Frame-Options DENY, Content-Security-Policy frame-ancestors 'none', X-Content-Type-Options nosniff and Referrer-Policy strict-origin-when-cross-origin, and no X-Powered-By; unit suite 184/184, typecheck and lint pass; reviewer PASS, security-checker PASS, tester PASS. The test sits under lib/ because Vitest only includes lib/**/*.test.ts
- [x] F9. Small hardening (N30) — done when: constant-time cron secret, month range, Zod env with https, CSV cell neutralising — test: route.db.test.ts, config tests, domain.test.ts — evidence: app/api/jobs/ingest/route.ts (SHA-256 then timingSafeEqual; month 01–12, not in the future), lib/dhis2/config.ts and lib/alerts/config.ts (Zod safeParse; a bad value, a remote http URL or a DHIS2 URL with a username or password reads as not configured), lib/dhis2/client.ts (an http remote URL is refused with Dhis2Error inside readUnits and readValues, so callers record a failure), lib/db-guard.ts (isLocalHostname), lib/domain.ts (toCsv neutralises = + - @, tab and carriage return in strings); route.db.test.ts (401 for wrong-length and wrong secrets; 400 for 2026-13 and next month; the month just ended and the current month accepted), lib/dhis2/config.test.ts, lib/alerts/config.test.ts, client.test.ts, domain.test.ts, ingest.db.test.ts ("records a plain-http remote instance as a failed pull instead of throwing"); touched unit files 57/57, DB files 13/13, unit suite 195/195, typecheck and lint pass; the month test and 6 unit tests failed before the change; reviewer FAIL (the http check threw outside the callers' try blocks) then PASS after the fix, security-checker PASS (its 2 low findings fixed), tester PASS. Gap: no test covers an http URL on the facility-import path; the reviewer confirmed from the code that both import paths catch it
- [x] F10. State activity view leaves out stateless auth rows (N31) — done when: activityScope excludes them — test: activity DB test — evidence: lib/queries/activity.ts (state role gets `{ stateName: scope.state }` only; the null branch is gone; other roles unchanged); new lib/queries/activity.db.test.ts 2/2 ("shows only their own state's rows, never stateless auth events or other states", which failed before the change; "still shows the national coordinator every row"); unit suite 195/195, typecheck and lint pass; reviewer PASS (listActivity is the only reader and the activity page its only caller), security-checker PASS (no CSV, export or notification reads activity_log), tester PASS
- [x] F11. Denied-role tests for every protected action (N20) — done when: each action in F11 has a passing refusal test — test: the new DB tests — evidence: new lib/actions/denied-roles.db.test.ts, 25/25 passed; each test checks the exact refusal message and an unchanged before/after snapshot (users, credentials, sessions, facility and disease mappings, alert levels, flag statuses, flag_log and activity_log counts). Cases: create account as officer, supervisor and national; as state for state, national and sysadmin roles, and for an officer posted in another state. Update, toggle and reset as officer, supervisor and national. Facility and disease mapping and import preview and apply as state. requestRefreshAction as officer and supervisor. setAlertLevelAction as state and sysadmin. transitionFlagAction as sysadmin. The state coordinator against a peer coordinator stays in accounts.db.test.ts (F4). Mutation check: with the role checks in setAlertLevelAction and requestRefreshAction commented out, 4 tests failed; restored, all pass and `git diff lib/actions/` is empty. No source change in this item; no action failed to refuse. Reviewer PASS, security-checker PASS (2 role checks that are not deny-by-default logged to IDEAS-LATER), tester PASS
- [x] F12. Unlinked diseases are not expected to report (N3) — done when: the reporting query filters linked diseases — test: ingest.db.test.ts unlink case — evidence: lib/dhis2/ingest.ts (the expected-pairs query adds `diseaseId: { in: diseases.map((d) => d.id) }`); lib/dhis2/ingest.db.test.ts "does not expect a report for a disease no longer linked to DHIS2" (unlinks Measles, pulls Cholera; expects 0 case reports and 0 flags for Measles that period) failed before the change ("expected 3 to be +0") and passes after; ingest DB file 9/9, unit suite 195/195, typecheck and lint pass; reviewer PASS (a value for an unlinked disease is still skipped before any write; the silent count uses the narrowed set), security-checker PASS, tester PASS
- [x] F13. A pull with DHIS2 connected and no period takes the month just ended (N12) — done when: runIngestion defaults to monthJustEnded() when a transport exists — test: ingest.db.test.ts cases — evidence: lib/dhis2/ingest.ts (the transport is worked out first; `period = options.period ?? (transport ? monthJustEnded() : await latestPeriod())`); requestRefreshAction unchanged except its doc comment, and the cron route's comment reworded; lib/dhis2/ingest.db.test.ts "pulls the month just ended when DHIS2 is connected and no month is named" (a spy sees the transport asked for 202611) failed before the change (expected '2026-11', got '2026-08') and passes after; "re-runs detection on the newest month held when DHIS2 is not connected" passes; ingest DB file 11/11, unit suite 195/195, typecheck and lint pass; reviewer PASS (the cron passes its period explicitly, both use WAT), security-checker PASS (no caller can choose a period), tester PASS
- [x] F14. One decision per flag state (N17) — done when: the transition is an interactive transaction conditional on the from-status — test: flags.db.test.ts stale-flag case — evidence: lib/actions/flags.ts (interactive `prisma.$transaction(async (tx) => …)`; `tx.flag.updateMany({ where: { id, status: from } })` runs first, and when 0 rows change it returns "Someone else decided this flag a moment ago. Reload to see their decision." with no flag_log, activity_log or notification row, and dispatchSoon and revalidatePath skipped); lib/actions/flags.db.test.ts "refuses a decision on a flag someone else moved on a moment ago, writing no log rows" (spied findFirst hands the action a stale flag) failed before the change (returned ok) and passes after; the officer-investigation test now also asserts exactly 1 flag_log row; flags and denied-roles DB files 37/37, flags file 12/12 on the tester's run, unit suite 195/195, typecheck and lint pass; reviewer PASS, security-checker PASS (its A-to-B-to-A note does not apply: the transitions in lib/roles.ts only move forward), tester PASS
- [x] F15. Situation report covers its month (N4) — done when: the report matches situation-report.html — test: report filter test; browser at 390px and 1280px — evidence: lib/domain.ts (`reportFlags` keeps the month's flags plus earlier open ones, and the month's outbreaks plus earlier open ones; `reportSummary` writes the summary with plain wording at 0, 1 and many, and never claims every facility reported); app/(dashboard)/export/page.tsx and situation-report.tsx (summary, tables, section 3 "Outbreaks and open flags carried forward" and CSV all use the same filtered rows; section headings are h2); lib/domain.test.ts 46/46 passed, including the empty-month and reportSummary cases; `npm test` 203/203, typecheck and lint clean; browser screenshots at 1280px and 390px match the mockup; reviewer FAIL twice on summary wording, both fixed as prescribed; security-checker PASS; tester PASS.
- [x] F16. No false all-clear without data (N5) — done when: worklist, queue and national show the no-reports sentence when no reports exist — test: check test; browser check — evidence: rebuilt 2026-12-13 twice after finish-stage code reviews (first build, including the browser checks of the sentences, in git history); lib/queries/system.ts `reportsArrived` counts only rows with a figure (`count: { not: null }`), so a pull that saved only null-count rows is "no reports" (reports-arrived.db.test.ts "does not count rows ingestion saved without a figure as reports", failed before: expected true to be false; 5/5); lib/domain.ts `monthState` checks owed first, so national keeps "X of N expected reports arrived …" whenever reports were owed, even if none arrived, and the national lead tests `!arrived` for `noReportsYet` (domain.test.ts "keeps the reporting line for a month whose owed reports all failed to arrive", failed before; 49/49, all four arrived/expected cases pinned); worklist and queue unchanged; typecheck and lint clean; reviewer PASS (all 8 open/arrived/expected cases checked), security-checker PASS, tester PASS. Not seen live: the owed-but-none-arrived month (dev data has reports for every month)
- [x] F17. Flags opens on open flags (N6) — done when: Flags matches flags.html — test: applyFilters tests; browser at 390px and 1280px — evidence: rebuilt 2026-12-13 for CR3 (first build, matching flags.html, in git history); lib/domain.ts `initialFilters(state, lga)`: a plain visit gets `EMPTY_FILTERS` (status "open"), a drill-down (`state` or `lga` param) gets those values with status "all"; app/(dashboard)/flags/all-flags.tsx uses it, so a drill-down still opens the filter bar; lib/domain.test.ts 48/48 (new `initialFilters` tests failed 2 before the change); typecheck and lint clean; browser on :3000 at 1280px and 390px: national Summary, Kaduna (Outbreak), opens /flags?state=Kaduna on "Any status, decided ones too", "11 of 17 flags", filter bar open; state plain /flags "7 open flags", filter bar closed; no sideways scroll at 390px; reviewer PASS, security-checker PASS, tester PASS. Not seen: a state whose only flag is confirmed (none in dev data), and the map's state link (same param and component)
- [x] F18. Alert level shown without "×" (N7) — done when: every place listed in F18 uses `formatLevel` — test: formatLevel unit test — evidence: lib/domain.ts `formatLevel(k)` (one decimal unless the level needs two, per CR2/v1.2: 2 → "2.0", 1.25 → "1.25"); both local `level()` helpers removed (thresholds/alert-levels.tsx, detector/page.tsx); formatLevel now used in flags/[id]/page.tsx ("X steps of the usual month-to-month variation", "X for [disease]"), flags/[id]/audit/page.tsx, components/dashboard/detector-chart.tsx (series names and aria-label), lib/actions/system.ts (activity detail and toast) and the lib/data.ts demo line; Alert levels lead gains "It is not a multiple of the usual cases."; no "×" left on a level in app, components or lib; lib/domain.test.ts 56/56 including formatLevel (failed before the change; covers 2, 2.5, 1.25, 1.75, 2.25, 2.999); `npm test` 213/213; typecheck and lint clean. reviewer FAIL on one-decimal rounding, resolved by CR2 (plan v1.2), fix verified; security-checker PASS; tester PASS. CLI and README "×" wording logged in IDEAS-LATER.
- [x] F19. True wording for a failed pull (N9) — done when: DHIS2_ON_FAILURE states no automatic retry — test: seen in the F22 walk — evidence: lib/dhis2/config.ts `DHIS2_ON_FAILURE` now reads "No automatic retry. The DHIS2 screen shows the failure; run the pull again by hand." It reaches the DHIS2 screen through lib/queries/system.ts:342 and app/(dashboard)/ingest/page.tsx:155 ("If a pull fails"); there is no retry code in lib/dhis2 or app/api/jobs, so the claim is true; `npm test` 213/213; lib/dhis2 tests 30/30; typecheck and lint clean. To be seen on screen in the F22 walk. reviewer PASS, security-checker PASS, tester PASS.
- [x] F20. Confirm before Reset password and Deactivate (N21) — done when: matches account-confirm.html — test: browser at 390px and 1280px — evidence: app/(dashboard)/users/manage-account-dialog.tsx (Reset password and Deactivate each open the house AlertDialog with the mockup's title, body and buttons; primary Reset password, destructive Deactivate; Reactivate and Save changes stay one click; server actions and their pending and error handling unchanged); body text checked true against lib/actions/accounts.ts (reset deletes every session and returns a temporary password; deactivate deletes every session) and lib/auth.ts; `npm test` 213/213, typecheck and lint clean; browser as system administrator at 1280px and 390px: both confirmations open with focus on Cancel, Escape and Cancel close only the confirmation, the account stays active; screenshots F20-reset and F20-deactivate at 1280px and 390px match account-confirm.html. No component test setup exists, so the screenshots are the evidence. Confirm path not clicked in a browser. reviewer PASS, security-checker PASS, tester PASS.
- [x] F21. Delete dead code; test the real scope rules (N32) — done when: the listed symbols are gone, the notifications.ts:13 comment is fixed, and facilityScope and notificationScope have tests — test: typecheck, lint, lib/queries/scope.db.test.ts — evidence: deleted `DHIS2_CONNECTION` and `CURRENT_PERIOD` (lib/data.ts), `countFacilities` (lib/queries/facilities.ts), `inScope`, `visibleFlags` and `scopedNotifications` (lib/domain.ts) with their 10 tests and now-unused imports, and the stray comment above `countOpenFlags` (lib/queries/flags.ts); no references remain in app, lib, components, scripts or prisma; lib/queries/notifications.ts comment fixed; new lib/queries/scope.db.test.ts 8/8 (facilityScope and notificationScope for officer, state, national and sysadmin; asserts the where-clause and the seeded rows); `npm test` 203/203 (213 minus the 10 deleted tests); typecheck and lint clean. reviewer PASS, security-checker PASS, tester PASS.
- [x] F22. Full check — done when: typecheck, lint, test and test:db pass in one run, and one timed walk as officer, state and national confirms F15–F20 — test: the suites and the walk notes — evidence: one run on 2026-12-13: typecheck clean, lint clean, `npm test` 203/203 (15 files), `npm run test:db` 118/118 (14 files). Timed walk notes in docs/plan/F22-WALK.md (officer 41 s, state 65 s, national 58 s, plus sysadmin 61 s for the screens only that role can reach): F15 pass (state and national report, 390px and 1280px); F16 pass where reachable (national January 2025 "No reports were due yet"; the no-reports sentence itself is covered by reports-arrived.db.test.ts because dev data has reports for every scope); F17 pass as state ("7 open flags", Any status "11 flags"; officers have no Flags screen); F18 pass (flag detail "steps", Alert levels lead and "1.25", no "×"); F19 pass, seen as sysadmin (national cannot open /ingest); F20 pass (both confirmations, Cancel only). No defects.

## Audit
Written by /play from the plan-auditor's verdict. Must say PASS before Status can be DONE.
Audit: PASS — 2026-12-13 (plan-auditor against v1.3 after F16's second rebuild: built as its line and CR1 say; typecheck and lint clean, `npm test` 220/220, `npm run test:db` 119/119; nothing unplanned since ed58c2f.)
Earlier: audit PASS — 2026-12-13 (plan-auditor against v1.3, after the finish-stage code review reopened F1, F6 and F16 and CR3 reopened F17: all four rebuilt as written; typecheck and lint clean, `npm test` 219/219, `npm run test:db` 119/119; nothing unplanned since d149aab. Browser check of F17 by its builder at 390px and 1280px.)
Earlier: audit PASS — 2026-12-13 (plan-auditor against v1.2: F1–F22 built as written, including CR1 and CR2; typecheck and lint clean, `npm test` 203/203, `npm run test:db` 118/118 re-run; security headers and the removed auth route checked live; Flags, Situation report and account confirmations checked in a browser at 390px and 1280px against the mockups, including the Flags empty-state sentence. Not seen live: the worklist and queue no-reports sentence (covered by reports-arrived.db.test.ts) and the confirm path of Reset password and Deactivate.)

## Change log
| Version | Date | Change | Why | Approved by |
|---|---|---|---|---|
| 0.1 | 2026-12-12 | Draft from FINDINGS.md; scope "as recommended" (21 findings) | plan-fix triage | Owner |
| 0.1 | 2026-12-12 | No mockup for F16, F18, F19 (wording only; before and after text is in Fix approach) | Owner chose "No mockup for wording" | Owner |
| 0.1 | 2026-12-12 | docs/design/DESIGN.md and tokens.css recorded from the current look | Owner chose "Record current look" | Owner |
| 0.2 | 2026-12-12 | Improvement round S1–S21 written in (all accepted); N33 password-check limit moved In; N13b added to Later; F15 section headings to `<h2>` (design-hook finding) | Improvement round | Owner |
| 1.0 | 2026-12-13 | Frozen: 22 items F1–F22; 3 mockups approved; F4 side effect accepted | plan-fix freeze | Owner |
| 1.1 | 2026-12-13 | CR1: F16 national uses `reportsArrived` instead of `reporting.expected === 0`; a month with reports but nothing owed says "No reports were due yet for [month]." | expected is 0 for early months that have reports, so the planned check gave a false sentence | Owner |
| 1.2 | 2026-12-13 | CR2: `formatLevel` shows one decimal unless the level needs two (2 → "2.0", 1.25 → "1.25") | Levels such as 1.25 and 1.75 exist and the detector recommends 1.25; one decimal showed them as 1.3 and 1.8 | Owner |
| 1.3 | 2026-12-13 | CR3: a Flags drill-down (`state` or `lga` param) starts on "Any status"; F17 reopened. F1, F6 and F16 reopened by the finish-stage code review (bugs inside their scope) | A state with only a confirmed outbreak opened as an empty list | Owner |
