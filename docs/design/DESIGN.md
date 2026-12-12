# Sentinel design

Recorded on 12 December 2026 from the shipped app, after the redesign of 19 to 21 November. This records the look; it does not change it. The tokens are in [tokens.css](tokens.css), copied from `app/globals.css`, which stays the source of truth.

## Look
- One font, Public Sans (`next/font/google`). Monospace only for code-like values, such as DHIS2 IDs.
- A white working surface. The light menu rail (`--sidebar`, #f1f4f2) carries the only tint, with a "Manage" group and an account menu.
- Brand teal `--brand` #1c6b7a for links, focus rings and the active item.
- Status colours are reserved for status and never used as chart series: critical (outbreak, refused), warning (needs action), success (closed, fine), neutral.
- Statuses show as a dot and a word, never colour alone.
- Radius 0.5rem. A sticky header with a blur.
- Light and dark themes (`next-themes`), chosen in My account.

## Components
- shadcn/ui in `components/ui/`, plus Sentinel's own in `components/dashboard/`: PageHeader, Panel, FlagRow with SignalBar, DataPager, AreaMap, DetectorChart, FlagDecision, FindingForm, RoleGate and DenialNotice.
- One primary button per view. A destructive action uses AlertDialog and names what happens.
- Lists use a compact pager. Long lists cap and offer "Show rows".

## Words
- Plain words over statistics. The officer's task comes first, then the reason, then the chart.
- Each role sees only what it needs to act (progressive disclosure).
- Sentence case. Dates follow `formatStamp` and `monthLabel` in lib.

## Accessibility
- WCAG 2.1 AA. Small grey text (`--faint`) still meets 4.5:1 on white.
- Every input is labelled. Focus is visible (`--ring`).
- Charts use a colour-blind-safe pair.
