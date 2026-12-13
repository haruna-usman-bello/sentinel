"use client";

import { ChevronDown, Download, Printer } from "lucide-react";
import { toast } from "sonner";

import { useDashboard } from "@/components/dashboard/dashboard-provider";
import { PageBody, PageHeader } from "@/components/dashboard/page-header";
import { Disclosure } from "@/components/dashboard/panel";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatStamp, isOpen, monthLong, reportSummary, STATUS_LABEL, toCsv } from "@/lib/domain";
import { stateCode } from "@/lib/geography";
import type { ConfirmedOutbreak } from "@/lib/queries/flags";
import type { Flag } from "@/lib/types";

export function SituationReport({
  flags: scopedFlags,
  carried,
  outbreaks,
}: {
  /** The flags raised for the period. */
  flags: Flag[];
  /** Flags from earlier months that are still open. */
  carried: Flag[];
  /** Outbreaks confirmed for the period (closed or not), and earlier ones still open. */
  outbreaks: ConfirmedOutbreak[];
}) {
  const { role, scope, user, period } = useDashboard();

  const area = role.key === "national" ? "Nigeria" : `${scope.state} State`;
  const areaHead =
    role.key === "national"
      ? "National: all states and the FCT"
      : `${scope.state} State`;
  const reference = `IDSR/${period.replace("-", "")}/${role.key === "national" ? "NAT" : stateCode(scope.state ?? "")}`;

  const month = monthLong(period);
  // "July" within the report's year, "December 2025" across it.
  const fromMonth = (p: string) =>
    p.slice(0, 4) === period.slice(0, 4) ? monthLong(p).split(" ")[0] : monthLong(p);
  const earlierOutbreaks = outbreaks.filter((o) => o.flag.period !== period);
  // The month's outbreaks are already among its flags, so only earlier ones are added.
  const csvFlags = [...scopedFlags, ...carried, ...earlierOutbreaks.map((o) => o.flag)];

  const csv = toCsv([
    ["type", "facility", "lga", "state", "disease", "period", "case_count", "z_score", "threshold_k", "status"],
    ...csvFlags.map((f) => [
      f.type,
      f.facilityName,
      f.lga,
      f.state,
      f.disease,
      f.period,
      f.cases ?? "",
      f.z ? f.z.toFixed(2) : "",
      f.k ? f.k.toFixed(1) : "",
      f.status,
    ]),
  ]);

  const confirmedIds = new Set(outbreaks.map((o) => o.flag.id));
  const byDisease = new Map<
    string,
    { flags: number; confirmed: number; silent: number; cases: number }
  >();
  for (const flag of scopedFlags) {
    const row = byDisease.get(flag.disease) ?? {
      flags: 0,
      confirmed: 0,
      silent: 0,
      cases: 0,
    };
    row.flags++;
    if (confirmedIds.has(flag.id)) row.confirmed++;
    if (flag.type === "non_reporting") row.silent++;
    row.cases += flag.cases ?? 0;
    byDisease.set(flag.disease, row);
  }

  const monthOutbreaks = outbreaks.length - earlierOutbreaks.length;
  const plural = (count: number, one: string, many: string) =>
    `${count} ${count === 1 ? one : many}`;
  // Section 3: the month's outbreaks, then earlier open outbreaks and flags, each named by its month.
  const section3 = [
    ...outbreaks.map(({ flag, closedOn }) => ({
      flag,
      status:
        flag.period !== period
          ? `Confirmed, open (from ${fromMonth(flag.period)})`
          : closedOn
            ? `Closed ${closedOn}`
            : "Confirmed, open",
    })),
    ...carried.map((flag) => ({
      flag,
      status: `${STATUS_LABEL[flag.status]} (from ${fromMonth(flag.period)})`,
    })),
  ];
  const openCount = scopedFlags.filter(isOpen).length;
  // A facility silent for two diseases is still one facility that failed to report.
  const silentCount = new Set(
    scopedFlags.filter((f) => f.type === "non_reporting").map((f) => f.facility),
  ).size;

  function download() {
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `situation-report-${period}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(`Downloading situation-report-${period}.csv`);
  }

  return (
    <>
      <PageHeader
        title="Situation report"
        periodScoped
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>
                Export
                <ChevronDown className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => window.print()}>
                <Printer /> Print or save as PDF
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={download}>
                <Download /> Download the data as CSV
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <PageBody>

        {/* Fixed print styling: this document is issued on paper, so it does not follow the app theme. */}
        <article className="border-border max-w-[760px] rounded-xl border bg-white px-5 py-7 text-[0.87rem] leading-[1.6] text-[#16211f] sm:px-11 sm:py-10 print:max-w-none print:border-none print:p-0">
          <header className="mb-5 flex items-start justify-between gap-5 border-b-2 border-[#16211f] pb-[13px]">
            <div>
              <div className="text-[1.05rem] font-bold">
                Nigeria Centre for Disease Control
              </div>
              <div className="text-[0.8rem] text-[#5d6b66]">
                Integrated Disease Surveillance and Response — monthly situation report
              </div>
            </div>
            <div className="text-right text-[0.8rem] leading-[1.7] text-[#5d6b66]">
              {monthLong(period).toUpperCase()}
              <br />
              {areaHead.toUpperCase()}
              <br />
              ISSUED {formatStamp()}
              <br />
              REF {reference}
            </div>
          </header>

          <h2 className="mb-[6px] text-[0.95rem] font-semibold text-[#16211f]">
            1. Summary
          </h2>
          <p className="m-0 mb-[10px]">
            {reportSummary(
              {
                signals: scopedFlags.length,
                open: openCount,
                carried: carried.length,
                monthOutbreaks,
                earlierOutbreaks: earlierOutbreaks.length,
                silent: silentCount,
              },
              area,
              month,
            )}
          </p>

          <h2 className="mt-[18px] mb-[6px] text-[0.95rem] font-semibold text-[#16211f]">
            2. Signals by disease
          </h2>
          <div className="overflow-x-auto"><table className="my-2 w-full border-collapse text-[0.79rem]">
            <thead>
              <tr>
                {["Disease", "Signals", "Confirmed", "Non-reporting", "Cases reported"].map(
                  (h) => (
                    <th
                      key={h}
                      className="border-b border-[#c9d3ce] bg-[#f0f3f1] px-2 py-[6px] text-left font-medium text-[#5d6b66]"
                    >
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {[...byDisease.entries()].map(([disease, row]) => (
                <tr key={disease}>
                  <td className="border-b border-[#e4eae7] px-2 py-[6px] font-semibold">
                    {disease}
                  </td>
                  <td className="border-b border-[#e4eae7] px-2 py-[6px]">{row.flags}</td>
                  <td className="border-b border-[#e4eae7] px-2 py-[6px]">
                    {row.confirmed || "—"}
                  </td>
                  <td className="border-b border-[#e4eae7] px-2 py-[6px]">
                    {row.silent || "—"}
                  </td>
                  <td className="border-b border-[#e4eae7] px-2 py-[6px]">
                    {row.cases || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <p className="m-0 text-[0.8rem] text-[#5d6b66]">
            Signals raised for {month}. Flags from earlier months that are still open are
            listed under 3.
          </p>

          <h2 className="mt-[18px] mb-[6px] text-[0.95rem] font-semibold text-[#16211f]">
            3. Outbreaks and open flags carried forward
          </h2>
          {section3.length ? (
            <div className="overflow-x-auto"><table className="my-2 w-full border-collapse text-[0.79rem]">
              <thead>
                <tr>
                  {["Facility", "LGA", "Disease", "Month", "Cases", "Status"].map((h) => (
                    <th
                      key={h}
                      className="border-b border-[#c9d3ce] bg-[#f0f3f1] px-2 py-[6px] text-left font-medium text-[#5d6b66]"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {section3.map(({ flag, status }) => (
                  <tr key={flag.id}>
                    <td className="border-b border-[#e4eae7] px-2 py-[6px]">
                      {flag.facilityName}
                    </td>
                    <td className="border-b border-[#e4eae7] px-2 py-[6px]">{flag.lga}</td>
                    <td className="border-b border-[#e4eae7] px-2 py-[6px]">
                      {flag.disease}
                    </td>
                    <td className="border-b border-[#e4eae7] px-2 py-[6px]">
                      {flag.period}
                    </td>
                    <td className="border-b border-[#e4eae7] px-2 py-[6px]">
                      {flag.cases ?? "—"}
                    </td>
                    <td className="border-b border-[#e4eae7] px-2 py-[6px]">
                      {status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          ) : (
            <p className="m-0">
              No outbreak was confirmed in {area} for {month}, and no earlier outbreak or
              flag is still open.
            </p>
          )}

          <h2 className="mt-[18px] mb-[6px] text-[0.95rem] font-semibold text-[#16211f]">
            4. Method
          </h2>
          <p className="m-0">
            Signals are raised by a moving-average / z-score detector over a six-month
            baseline, at a per-disease threshold k. Reporting-completeness flags are
            raised where a facility with an established reporting history submits nothing
            for the expected period.
          </p>

          <div className="mt-[34px] grid grid-cols-2 gap-7 text-[0.78rem]">
            <div className="mt-[38px] border-t border-[#16211f] pt-[6px] text-[#5d6b66]">
              Prepared by — {user.name}
            </div>
            <div className="mt-[38px] border-t border-[#16211f] pt-[6px] text-[#5d6b66]">
              Approved by — State Epidemiologist
            </div>
          </div>
        </article>

        <Disclosure
          className="no-print max-w-[760px]"
          title="The data behind it"
          note={`situation-report-${period}.csv, ${plural(csvFlags.length, "row", "rows")}`}
        >
          <div className="flex flex-col gap-3">
            <pre className="bg-secondary m-0 max-h-80 overflow-auto rounded-lg p-3.5 font-mono text-[0.78rem] leading-[1.7]">
              {csv}
            </pre>
            <div>
              <Button variant="outline" onClick={download}>
                <Download className="size-4" />
                Download CSV
              </Button>
            </div>
          </div>
        </Disclosure>
      </PageBody>
    </>
  );
}
