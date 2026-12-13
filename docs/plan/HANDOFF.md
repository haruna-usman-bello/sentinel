# Handoff: Fix Plan v1.0 build

Updated 2026-12-13, after F3.

## Where things stand
- Branch `fix/plan-v1`. The plan is BUILDING v1.0 ([BUILD-PLAN.md](BUILD-PLAN.md)).
- Done and committed: F1 (seed guard, `lib/db-guard.ts`), F2 (DB tests run on `sentinel_test` via `lib/test/global-setup.ts`), and F3 (auth route removed; lockout race closed with a per-address advisory lock; phone and password changes share the lockout).
- Next: F4 (accountScope for the state role), then F5 to F22 in order.

## How each item is run
- One builder per item. Then reviewer, security-checker and tester in parallel. Fixes go back to the same builder. The conductor ticks and commits `F#: <item>`.
- Logs go to the session scratchpad, in `build/F#.log`.
- DB tests now run on `sentinel_test` and never touch the developer database. Run one test command at a time.
- Ideas raised during the build go to [IDEAS-LATER.md](IDEAS-LATER.md), for example the `pg` devDependency.

## Update 2026-12-13, 06:30
- F4, F5 and F6 are committed.
- F7's code is in the working tree, uncommitted: Zod on facility import and preview, account IDs, notification IDs, updateAccountAction and the dev sign-in. Its 9 new tests failed before the change.
- F7 is not proven yet. The machine load average reached 200 to 310, from other sessions, not this build, and the test-database seed timed out (P2028).
- Next step: once the load is under 20, run `npx vitest run --config vitest.db.config.mts lib/actions/accounts.db.test.ts lib/actions/facilities.db.test.ts lib/actions/notifications.db.test.ts`, then `npm test`. Then the F7 tester, then tick and commit.

## Update 2026-12-13, about 08:00
- F7 is committed (b6a2e3c). F8 (security headers) is being built.
- The load stayed at 70 to 170 from other sessions. Tests still passed at about 70, so treat a seed timeout (P2028) as load and re-run once.

## Update 2026-12-13, 09:45
- F1 to F8 are committed (last: cebb18e F8).
- F9 (small hardening: cron secret, month range, env Zod with https, CSV cells) is being built, uncommitted.
- To resume in a fresh session: read this file and BUILD-PLAN.md, check `git status`, and finish F9's checks if its files are in the working tree. Otherwise rebuild F9 from its Fix approach. Then continue with F10.

## Update 2026-12-13, after F11
- F1 to F11 are committed (last: 809b2ca F11).
- Next: F12 (the ingest reporting query filters to linked diseases), then F13. Both touch lib/dhis2/ingest.ts and ingest.db.test.ts, so build them one after the other.
- IDEAS-LATER now holds 5 rows, all raised by checks during the build.

## Update 2026-12-13, after F14
- F1 to F14 are committed (last: 9e0136d F14). Everything left changes screens or code: F15 to F20 are screen items built to the approved mockups in docs/plan/mockups/, then F21 (dead code) and F22 (full check and walk).
- Screen items need a browser check at 390px and 1280px. Start `npm run dev` on port 3000 (dap-cms sometimes holds 3001; leave it alone) and stop the server after each item.

## Notes for later items
- F5 changes the counting window in `signInLockout` (lib/sign-in-throttle.ts). It now runs inside `startPasswordAttempt` under the advisory lock, and its signature takes a transaction client.
- Plan line "F1's guard is what lets F2 run `migrate reset` safely" (What later items need) is stale. F2 uses `migrate deploy` plus `db seed`, as its own Fix approach says.
- Port 3001 belongs to dap-cms. Sentinel's dev server uses 3000, and the builder stops it after each browser check.
