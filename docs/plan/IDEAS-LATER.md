# Ideas for later: Sentinel
Ideas that came up during a build. They are never built in the current run. Raise them in the next plan-build or plan-fix.

| Date | Plan version | Idea | Why it might help | Raised by |
|---|---|---|---|---|
| 2026-12-13 | v1.0 | Declare `pg` (and `@types/pg`) as devDependencies | lib/test/global-setup.ts imports `pg`, which is only present through @prisma/adapter-pg; a dependency change could drop it | reviewer (F2) |
