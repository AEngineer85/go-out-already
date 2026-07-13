import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * Lightweight DB keep-alive endpoint.
 * Called daily by Vercel Cron to prevent Supabase free-tier from pausing
 * after 7 days of inactivity.
 */

// Without this, Next 14 statically renders this GET handler at build time and
// Vercel serves a cached response — the queries below never run, Supabase sees
// no activity, and the project gets paused anyway.
export const dynamic = "force-dynamic";

export async function GET() {
  // Keep the direct Postgres connection warm
  let dbOk = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch {
    // fall through — still attempt the REST ping below
  }

  // Supabase measures "activity" at its API gateway, not on direct Postgres
  // connections, so also hit the REST endpoint. Any response (even 4xx from
  // RLS) registers as activity.
  let restOk = false;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;
  if (supabaseUrl && supabaseKey) {
    try {
      await fetch(`${supabaseUrl}/rest/v1/`, {
        headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` },
        signal: AbortSignal.timeout(10_000),
        cache: "no-store",
      });
      restOk = true;
    } catch {
      // reported in response body
    }
  }

  return NextResponse.json({
    ok: dbOk,
    rest: supabaseUrl && supabaseKey ? restOk : "not configured",
    ts: new Date().toISOString(),
  });
}
