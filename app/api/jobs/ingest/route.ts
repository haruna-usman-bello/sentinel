import { createHash, timingSafeEqual } from "node:crypto";

import { runIngestion } from "@/lib/dhis2/ingest";
import { monthJustEnded, monthsBefore } from "@/lib/domain";

/**
 * The scheduled monthly cycle: pull the month's case counts from DHIS2 and
 * run detection on what arrived.
 *
 *   GET  /api/jobs/ingest                  the month that has just ended
 *   POST /api/jobs/ingest?period=2026-08   a particular month
 *
 * Both require `Authorization: Bearer $CRON_SECRET`. Vercel Cron issues a
 * GET and sets that header itself from the project's CRON_SECRET; POST is
 * there for running a month by hand.
 */

/** A pull and a detection run take longer than a page render is allowed. */
export const maxDuration = 60;

/** Prisma needs a real Node runtime, not the edge one. */
export const runtime = "nodejs";

/** Hashing first gives equal-length buffers, so the compare leaks neither content nor length. */
function sameSecret(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

async function handle(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  const provided = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  // Without a secret configured the job is closed rather than open.
  if (!secret || provided == null || !sameSecret(provided, secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // The schedule runs on the 5th, for the month that has just ended.
  // Ingestion's own default, the newest month already held, would pull that
  // same month every time and never move on to a new one.
  const period = new URL(request.url).searchParams.get("period") ?? monthJustEnded();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    return Response.json({ error: "period must be YYYY-MM" }, { status: 400 });
  }
  // Later than the current month exactly when the month before it is later than the one just ended.
  if (monthsBefore(period, 1)[0] > monthJustEnded()) {
    return Response.json({ error: "period must not be a month still to come" }, { status: 400 });
  }

  const run = await runIngestion({ period });
  return Response.json(run, { status: run.status === "fail" ? 502 : 200 });
}

export const GET = handle;
export const POST = handle;
