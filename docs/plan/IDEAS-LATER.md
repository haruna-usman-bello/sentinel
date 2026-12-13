# Ideas for later: Sentinel
Ideas that came up during a build. They are never built in the current run. Raise them in the next plan-build or plan-fix.

| Date | Plan version | Idea | Why it might help | Raised by |
|---|---|---|---|---|
| 2026-12-13 | v1.0 | Declare `pg` (and `@types/pg`) as devDependencies | lib/test/global-setup.ts imports `pg`, which is only present through @prisma/adapter-pg; a dependency change could drop it | reviewer (F2) |
| 2026-12-13 | v1.0 | Raise `serverActions.bodySizeLimit` or import the facility register in batches | Next keeps the default 1 MB limit for server-action bodies, so a register much larger than the 1,166-facility Sierra Leone demo would be refused before the import schema sees it | security-checker (F7) |
