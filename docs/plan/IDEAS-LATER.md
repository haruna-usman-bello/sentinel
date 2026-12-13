# Ideas for later: Sentinel
Ideas that came up during a build. They are never built in the current run. Raise them in the next plan-build or plan-fix.

| Date | Plan version | Idea | Why it might help | Raised by |
|---|---|---|---|---|
| 2026-12-13 | v1.0 | Declare `pg` (and `@types/pg`) as devDependencies | lib/test/global-setup.ts imports `pg`, which is only present through @prisma/adapter-pg; a dependency change could drop it | reviewer (F2) |
| 2026-12-13 | v1.0 | Raise `serverActions.bodySizeLimit` or import the facility register in batches | Next keeps the default 1 MB limit for server-action bodies, so a register much larger than the 1,166-facility Sierra Leone demo would be refused before the import schema sees it | security-checker (F7) |
| 2026-12-13 | v1.0 | Record the target account's state on activity rows written by system-administrator account actions | Since F10 a state coordinator sees only rows tagged with their state; sysadmin actions on that state's accounts are logged with no state (lib/actions/accounts.ts:165,290,321), so the coordinator no longer sees them | security-checker (F10) |
| 2026-12-13 | v1.0 | Make `requestRefreshAction` list the roles it allows (lib/actions/system.ts:25) | It refuses officer and supervisor and allows any other role, so a role added later would get refresh by default; deny-by-default rule | security-checker (F11) |
| 2026-12-13 | v1.0 | Add an explicit role check refusing a sysadmin account in `createAccountAction` (lib/actions/accounts.ts:73) | Today only the form schema's role enum (lib/validation.ts:64) stops it; it holds on the server, but one schema edit would open it | security-checker (F11) |
| 2026-12-13 | v1.1 | Worklist: hide or reword the empty-group text "Nothing new to open. You are up to date." (app/(dashboard)/worklist/page.tsx:112) when no reports have arrived for the month | F16 changes only the lead sentence, as planned; the group text still reads as an all-clear under the new no-reports lead | F16 builder |
| 2026-12-13 | v1.1 | Drop "×" from alert levels in CLI and seed logs and the README (scripts/evaluate.ts:45,60, prisma/seed.ts:268, scripts/bootstrap.ts:50, README.md:135) | F18 covers only what users see in the app; these are developer-facing | reviewer (F18) |
| 2026-12-13 | v1.2 | Manage account: when a confirmed reset or deactivate fails, return focus to the dialog (`onCloseAutoFocus` on AlertDialogContent, app/(dashboard)/users/manage-account-dialog.tsx:174-196) | The trigger is disabled while the action runs, so focus may land on body after an error | reviewer (F20) |
