# Sentinel findings, 12 December 2026

The plan-fix scan, before Fix Plan v1.0. Nothing was changed.

Scans run:
- Health: typecheck and lint pass; unit tests pass (149 of 149); DB tests 39 of 40 (see N24).
- Security: the security-checker agent, plus gitleaks over all 67 commits (clean).
- Code: ponytail-audit and ponytail-debt.
- UX: ux-heuristics and design-critique, on the code. The screenshots in docs/figures predate the 21 November redesign.
- Value: product-value-check "after", including the come-back check.

Not run:
- semgrep and npm audit (need the network).
- plan-auditor (there was no earlier plan).

"Checked" means the finding was confirmed against the code in this session. The other rows come from one scan only.

Recommendations are ponytail ultra: In only for security, wrong data, data loss, and anything the build itself needs. Everything else goes to Later.

| ID | Area | Severity | Finding (plain words) | Evidence | Proposed fix | Effort | Checked | Recommend |
|---|---|---|---|---|---|---|---|---|
| N1 | Security | high | The 5-wrong-passwords lockout can be skipped by posting to Better Auth's own route `/api/auth/sign-in/email`. The same route lets a user rename themselves or change password with no activity-log entry. | app/api/auth/[...all]/route.ts:5; lib/sign-in-throttle.ts:16-19 | Delete the catch-all route. Every auth call is server-side (`auth.api.*` in lib/session-actions.ts, lib/session.ts, lib/actions/accounts.ts); no client uses `/api/auth`. | S | yes | In |
| N2 | Security | high | A state coordinator can reset the password of another state coordinator in the same state, and receive the temporary password. Deactivate and rename have the same gap. That is an account takeover. | lib/queries/accounts.ts:43; lib/actions/accounts.ts:260,290 | In `accountScope`, give the state role `{ stateName, role: { in: ["officer", "supervisor"] } }` | S | yes | In |
| N3 | Data | high | Unlinking a disease from DHIS2 makes the next pull write empty reports for it, which raises a "No report" flag at every facility that ever reported it. | lib/dhis2/ingest.ts:121-125 (expected pairs ignore which diseases are linked) | Count only linked diseases as expected | S | yes | In |
| N4 | Data | high | The "monthly" situation report counts every flag up to that month, not that month. After a year the printed report shows misleading totals. | app/(dashboard)/export/page.tsx:17; lib/queries/flags.ts:110; export/situation-report.tsx:64-83 | Build it from flags for the chosen month, plus outbreaks still open | S | yes | In |
| N5 | Data | high | With no data at all, the worklist and queue say "Nothing needs you" and the national page says "All 36 states have nothing open". That is a false all-clear. | worklist/page.tsx:99; queue/page.tsx:85; national/page.tsx:129-130 | When no reports exist for the month, say "No reports have arrived for [month] yet" | S | yes | In |
| N6 | UX | high | Flags opens on every flag ever raised, closed ones included, while the menu badge counts only open ones. Dashboard counts link to lists that do not match them. | flags/page.tsx:15; flags/all-flags.tsx:28-33 | Default to open flags, with one "Show decided flags too" switch | S | yes | In |
| N7 | UX | high | "×" means two things. On a flag it means "times the usual cases". On Alert levels it means steps of variation, so "2.00×" reads as "double the usual", which it is not. | thresholds/alert-levels.tsx:18,112-126; detector/page.tsx:46,194,204 | Show the alert level as a plain number with a word, and keep "× usual" for case ratios only | S | no | In |
| N8 | Ops | high | The monthly job may pass its 60 s limit at 1,166 facilities: about 2,300 upserts, one at a time, in one transaction. | app/api/jobs/ingest/route.ts:17; lib/dhis2/ingest.ts:137-145 | First read durationMs of the live October pulls (ingest_run). Batch only if they are near 60 s. | M | no | Later: the live Jan–Sep pulls succeeded |
| N9 | Ops | high | A failed pull is not retried and nobody is told, though the DHIS2 screen promises both. | lib/dhis2/ingest.ts; ingest screen text | Make the screen say what really happens; do not build a retry | S | no | In (words only) |
| N10 | Value | high | A fresh deployment needs about 4 months of pulls before it can raise a flag: each pull fetches one month, and the detector needs 3 earlier months. | lib/dhis2/ingest.ts:195; lib/detector/core.ts:24-27 | Fetch the last few months on the first pull | M | no | Won't fix: the live site already holds Jan–Sep |
| N11 | Value | high | Alerts reach nobody: email is not set up, and officers and supervisors have no notifications screen by design. | alert-delivery plan | Set RESEND_API_KEY and ALERT_FROM_EMAIL (owner's step) | — | — | Won't fix in code: already decided (Resend later) |
| N12 | Data | medium | The "Run pull" button always pulls the newest month already held, so it never moves to a new month. The cron had the same bug, fixed with `monthJustEnded()`. | lib/actions/system.ts:40; lib/dhis2/ingest.ts:180-186 | `runIngestion({ period: monthJustEnded() })` | S | yes | In |
| N13 | Security | medium | Anyone can lock any account out, again and again, by typing wrong passwords for its email. An administrator's password reset does not lift the lock, though the message tells people to ask for one. | lib/sign-in-throttle.ts:24-38; lib/session-actions.ts:28-36 | Count only failures since the last password reset | S | no | In |
| N14 | Security | medium | DHIS2 responses are cast to types, not checked. Negative case counts are accepted. | lib/dhis2/client.ts:84,105-116; ingest.ts:133 | Zod schemas for the responses; reject negative counts | S | no | In (Zod at every boundary) |
| N15 | Security | medium | Server actions take browser input without Zod: the facility import (rows, LGAs, levels, written as sent; sysadmin only), and the account and notification IDs (an object becomes a Prisma filter). | lib/actions/facilities.ts:29-52; lib/facilities/import.ts:123-170; lib/actions/accounts.ts:260,290; lib/actions/notifications.ts:20 | Zod on every action input; rebuild the import plan on the server and accept only the chosen org-unit IDs | M | no | In (Zod at every boundary) |
| N16 | Security | medium | No security headers: no CSP or frame-ancestors (so the flag-decision buttons can be clickjacked), no nosniff, no Referrer-Policy. X-Powered-By is sent. | next.config.ts:3-5 | `headers()` and `poweredByHeader: false` | S | no | In |
| N17 | Data | medium | Two people deciding the same flag at once both succeed, and the audit trail records both. | lib/actions/flags.ts (transition) | Update only `where status = from`; refuse if 0 rows changed | S | no | In |
| N18 | Data loss | medium | The seed wipes every table and has no guard against a production database. | prisma/seed.ts:53-60 | Refuse unless the database host is local | S | yes | In |
| N19 | Tests | medium | The DB tests have no reset or isolation, so they fail once local data drifts (1 fails today: flag F10 2026-08 is under investigation in the local DB). /play needs a green test:db as evidence. | lib/actions/flags.db.test.ts:146-152; vitest.db.config.mts | Separate test database with a local-host guard; `prisma migrate reset` and seed in globalSetup | S | yes | In |
| N20 | Tests | medium | Account, mapping, import and refresh actions have no denied-role tests. The playbook asks for one per protected route. | lib/actions/*.ts | A denied-role test per action | M | no | In |
| N21 | UX | medium | Reset password and Deactivate act on one click, with no confirmation. | users screen | AlertDialog naming what happens (house component) | S | no | In |
| N22 | Security | medium | Failed sign-ins grow the activity log without limit, and the activity, flags and notifications pages load whole tables and page in the browser. | lib/sign-in-throttle.ts:47-63; lib/queries/activity.ts:35 | Server-side paging; index (kind, actorName, at) | M | no | Later |
| N23 | Security | medium | The system administrator, who may not see case data, can create a national account or reset a coordinator's password and receive it. | lib/roles.ts:88-92; lib/actions/accounts.ts:64-76,290 | Tell the person and the national coordinator, or need a second approver | M | no | Won't fix: account administration is the sysadmin's job; your call |
| N24 | Data | medium | Two pulls at once give a 500 and duplicate alerts. | lib/detector; lib/alerts | Lock or cooldown | M | no | Later |
| N25 | Data | medium | A "No report" flag stays open after the late report arrives. | lib/detector | Close it on the next pull | M | no | Later |
| N26 | Ops | medium | The facility import can time out halfway; the ingest page sets no maxDuration. | app/(dashboard)/ingest | maxDuration | S | no | Later: the 1,166-facility import worked in October |
| N27 | Perf | medium | Confirming a flag waits for up to 25 alert sends, one at a time. | lib/actions/flags.ts | `after()` | S | no | Later: nothing is sent until Resend is set up |
| N28 | Value | medium | The default alert level 2.0 catches under half of outbreaks, by the report's own evaluation. | prisma/schema.prisma:153 | The national coordinator sets it in the app | — | no | Won't fix: a setting, not a bug |
| N29 | UX | medium | 12 other medium UX items: no back link from a flag for coordinators; alerts don't link to their flag; unlimited notifications; 8 rows per page and no filter on Accounts; national map key wording; national map and summary disagree; report jargon and wrong "Approved by"; Alert levels and Detector accuracy split; an `npm` command shown to a coordinator; "Connected" with no disease linked; mapping-field screen-reader labels; Reporting "Show all" lists every facility. | scratchpad ux.md | per item | S–M | no | Later |
| N30 | Security | low | Small hardening: the cron secret is compared with `!==` and accepts month 13 or future months; env vars have no Zod check and DHIS2_BASE_URL may be http; CSV cells starting `= + - @` are not neutralised. | app/api/jobs/ingest/route.ts:24-36; lib/dhis2/config.ts:31-50; lib/alerts/config.ts:25-35; lib/domain.ts:323-329 | timingSafeEqual and month range; Zod env schema requiring https; prefix risky CSV cells with `'` | S | partly | In |
| N31 | Privacy | low | State coordinators see auth events that have no state: national and sysadmin sign-ins with IP, and failed sign-ins for any email. | lib/queries/activity.ts:28 | Keep stateless auth events out of the state view | S | no | In |
| N32 | Code | low | Dead code: DHIS2_CONNECTION, countFacilities, inScope, visibleFlags, scopedNotifications (about 60 lines). | scratchpad code.md | Delete | S | no | In |
| N33 | Security | low | Lesser items: no attempt limit on the phone-change password check; a state coordinator can start pulls repeatedly; temporary passwords are not forced to change; permanent send failures retried 4 times; a national coordinator is alerted about their own confirmation. | scratchpad security.md, code.md | per item | S | no | Later |
| N34 | UX | low | 13 low UX items (wording, a stale "All flags" link, the 774-LGA filter, no Copy button for the temporary password, and others). | scratchpad ux.md | per item | S | no | Later |
| N35 | Value | low | SMS leftovers (README, Twilio code), and "36 states" hardcoded on a Sierra Leone demo. | lib/alerts; national/page.tsx:129 | Remove SMS code; take the state count from the data | S | no | Later |

## Owner steps, outside the code
- Rotate CRON_SECRET in production and locally. The current value was pasted in a chat.
- Remove ADMIN_PASSWORD from the local .env once bootstrap is done. Rotate it if production uses the same value.
- The screenshots in docs/figures predate the 21 November redesign. Retake them if the report is resubmitted. This plan leaves docs/figures and docs/report untouched.
