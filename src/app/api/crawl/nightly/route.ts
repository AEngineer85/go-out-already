import { NextResponse } from "next/server";

/**
 * Nightly crawl trigger, called by Vercel Cron (see vercel.json).
 *
 * Vercel sends `Authorization: Bearer ${CRON_SECRET}` automatically when the
 * CRON_SECRET env var is set on the project. The manual trigger at
 * /api/crawl/trigger stays session-gated for the admin UI; this route exists
 * so the crawl runs without anyone logged in.
 */

export const dynamic = "force-dynamic";
// Render's free tier spins the crawler down when idle; allow time for the
// cold start plus retries.
export const maxDuration = 60;

const RETRY_DELAYS_MS = [5_000, 15_000];

export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json(
      { error: "CRON_SECRET not configured" },
      { status: 500 }
    );
  }
  if (req.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const crawlerUrl = process.env.CRAWLER_URL;
  if (!crawlerUrl) {
    return NextResponse.json(
      { error: "Crawler URL not configured" },
      { status: 500 }
    );
  }

  let lastError = "";
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt - 1]));
    }
    try {
      const response = await fetch(`${crawlerUrl}/run`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.CRAWLER_SECRET}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(25_000),
        cache: "no-store",
      });
      if (response.ok) {
        return NextResponse.json({ message: "Nightly crawl triggered" });
      }
      lastError = `Crawler responded ${response.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return NextResponse.json(
    { error: `Failed to trigger crawler: ${lastError}` },
    { status: 502 }
  );
}
