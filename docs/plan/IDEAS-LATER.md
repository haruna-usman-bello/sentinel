# Ideas for later: Sentinel
Ideas that came up during a build. They are never built in the current run. Raise them in the next plan-build or plan-fix.

| Date | Plan version | Idea | Why it might help | Raised by |
|---|---|---|---|---|
| 2026-12-13 | v1.0 | Declare `pg` (and `@types/pg`) as devDependencies | lib/test/global-setup.ts imports `pg`, which is only present through @prisma/adapter-pg; a dependency change could drop it | reviewer (F2) |
| 2026-12-13 | v1.0 | Raise `serverActions.bodySizeLimit` or import the facility register in batches | Next keeps the default 1 MB limit for server-action bodies, so a register much larger than the 1,166-facility Sierra Leone demo would be refused before the import schema sees it | security-checker (F7) |
| 2026-12-13 | v1.0 | Record the target account's state on activity rows written by system-administrator account actions | Since F10 a state coordinator sees only rows tagged with their state; sysadmin actions on that state's accounts are logged with no state (lib/actions/accounts.ts:165,290,321), so the coordinator no longer sees them | security-checker (F10) |
