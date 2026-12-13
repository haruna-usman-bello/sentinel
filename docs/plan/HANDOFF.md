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

## Notes for later items
- F5 changes the counting window in `signInLockout` (lib/sign-in-throttle.ts). It now runs inside `startPasswordAttempt` under the advisory lock, and its signature takes a transaction client.
- Plan line "F1's guard is what lets F2 run `migrate reset` safely" (What later items need) is stale. F2 uses `migrate deploy` plus `db seed`, as its own Fix approach says.
- Port 3001 belongs to dap-cms. Sentinel's dev server uses 3000, and the builder stops it after each browser check.
