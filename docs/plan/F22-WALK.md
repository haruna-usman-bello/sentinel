# F22 walk (plan v1.2, branch fix/plan-v1, dev server :3000, developer DB, dev picker sign-in)

Times (sign-in to last check): officer 41 s, state 65 s, national 58 s, sysadmin 61 s. (Screenshots, page loads and notes included; not human pace.)

| role | check | item | pass/fail | note |
|---|---|---|---|---|
| officer (Zaria) | worklist lead | F16 | pass (partial) | "3 flags under investigation in Zaria LGA. Nothing new to open." Reports exist, so the no-reports sentence cannot show; covered by tests |
| officer | Flags list, open only, "N open flags" | F17 | not seen | /flags says "Not available to your role" for officer; Flags is a state/national screen. Seen as state instead |
| officer | flag detail level wording | F18 | pass | "Above normal by 3.42 steps of the usual month-to-month variation", "Alert level 2.0 for Cholera"; no "×" on page |
| state (Kaduna) | lead / queue | F16 | pass (partial) | /state lead: "7 flags are open ... 17 of 20 expected reports arrived". /queue is the supervisor screen (state gets "Not available"). Supervisor /queue lead seen: "3 flags await your decision in Zaria LGA...". No-reports sentence not seen (data exists) |
| state | Flags default | F17 | pass | "7 open flags", filter bar closed, matches menu badge 7; status "Open (to open or under investigation)" |
| state | Any status | F17 | pass | "Any status, decided ones too" gives "11 flags", filter count 1 |
| state | Situation report Aug 2026, 1280px | F15 | pass | summary: "6 signals were raised ... 6 remain open. 1 more flag from earlier months is still open ... 2 earlier outbreaks are still open"; h2 x4; section 3 "Outbreaks and open flags carried forward", rows "(from July)" / "(from June)" |
| state | Situation report 390px | F15 | pass | no page overflow (390/390); section 3 and signals tables scroll sideways inside the card, Status column clipped until scrolled |
| state | alert levels / detector | F18 | n/a | /thresholds and /detector are "Not available to your role" for state; seen as national |
| national | summary lead, Jan 2025 | F16 | pass | "No flag is open anywhere. No reports were due yet for January 2025." Below it: "All 36 states and the FCT have nothing open and no missing reports for January 2025." (consistent, but reads like an all-clear) |
| national | Situation report | F15 | pass | same structure as state; 3 earlier flags + 2 earlier outbreaks carried forward; h2 x4 |
| national | DHIS2 screen | F19 | not seen as national | /ingest "Not available to your role"; seen as sysadmin: step 1 (collapsed) "If a pull fails" = "No automatic retry. The DHIS2 screen shows the failure; run the pull again by hand." pass |
| national | Alert levels lead | F18 | pass | "It is not a multiple of the usual cases."; levels 2.0, "Testing recommends 1.25", no "×" |
| national | Detector accuracy | F18 | pass | 1.25, 2.0 shown, no "×" |
| sysadmin | Manage > Reset password | F20 | pass | alertdialog "Reset NCDC National Coordinator's password?", focus on Cancel; Cancel closes only the confirmation, Manage dialog stays, status Active |
| sysadmin | Manage > Deactivate | F20 | pass | alertdialog "Deactivate ...?", focus on Cancel; Cancel closes; 390px also opened and cancelled. Never confirmed |

Screenshots: build/F22-*.png (officer worklist/flags(denied)/flag-detail, state queue/flags default/any/report 1280+390, national aug/jan2025/report/alert levels/detector, sysadmin dhis2/reset/deactivate 1280 + deactivate 390, supervisor queue).

Defects: none. Notes: F17 empty-state sentence and F16 no-reports sentence for worklist/queue/state not reachable with current dev data.
