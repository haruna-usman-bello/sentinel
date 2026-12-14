# Handoff: Fix Plan v1.3

Updated 2026-12-14. The build is finished.

## Where things stand
- Branch `fix/plan-v1` is pushed. PR #1 (https://github.com/haruna-usman-bello/sentinel/pull/1) is open, not merged and not deployed. Merge and deploy are the owner's call.
- [BUILD-PLAN.md](BUILD-PLAN.md) reads `Status: DONE v1.3 — 2026-12-13`. All 22 items F1–F22 are ticked, and the audit passed against v1.3.
- Three change requests were approved: CR1 (v1.1), CR2 (v1.2) and CR3 (v1.3). See [CHANGE-REQUESTS.md](CHANGE-REQUESTS.md).
- The finish-stage code review reopened F1, F6, F16 and F17. Each was rebuilt and re-audited. F16 was rebuilt twice.
- Final check:
  - typecheck and lint are clean;
  - `npm test` passes 220/220;
  - `npm run test:db` passes 119/119;
  - gitleaks found no leaks;
  - pre-release gave GO.
- Product value, before and after: value 12/20, come-back 13/20.

## Before deploying
- Confirm `CRON_SECRET` is set on production. The ingest route stays closed without it.
- Confirm the DHIS2 and alert URLs use https. Plain http is refused for remote hosts.

## Not seen live
These rest on unit and DB tests only:
- a month with no reports, or with reports owed but none arrived;
- a state whose only flag is a confirmed outbreak;
- the confirm path of Reset password and Deactivate.

## Open
- [IDEAS-LATER.md](IDEAS-LATER.md) holds 18 rows for the next plan-fix.
- Three retro proposals wait on the owner's yes. Lessons are in `~/.claude/playbook/lessons.md`.
  - A: /play runs `code-review` before the plan-auditor.
  - B: the reviewer agent checks who writes the rows a query reads, and what an old parser accepted.
  - C: /play waits on helpers in one foreground loop.
- Untracked and never to be committed: `docs/figures/`, `docs/report/`, and `.vscode/` (created by the editor).
