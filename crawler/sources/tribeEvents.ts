/**
 * Tribe Events Calendar (The Events Calendar) REST API scraper
 *
 * Generalizes the original Uptown Westerville scraper across every site
 * running the plugin. Endpoint shape is standardized by the plugin:
 *   GET {base}/wp-json/tribe/events/v1/events?per_page=100&start_date=...&page=N
 *
 * Timestamps ("2026-04-15 18:30:00") are the site's local time — Eastern for
 * all sites listed here — so no timezone conversion is needed.
 */

import axios from "axios";
import type { RawEvent } from "../src/types";

const PER_PAGE = 100;

interface TribeSiteConfig {
  /** Site origin, no trailing slash */
  baseUrl: string;
  sourceName: string;
  /** Fallback locationName when the event has no venue */
  defaultLocation: string;
  /** Fallback sourceUrl when the event has no url */
  fallbackUrl: string;
}

const TRIBE_SITES: TribeSiteConfig[] = [
  {
    baseUrl: "https://uptownwestervilleinc.com",
    sourceName: "Uptown Westerville",
    defaultLocation: "Uptown Westerville",
    fallbackUrl: "https://uptownwestervilleinc.com/uwi-presents/",
  },
  // Fairfield County CVB — covers Buckeye Lake south shore, Lancaster, and
  // county-wide events incl. Tour de Buckeye Lake (cycling)
  {
    baseUrl: "https://visitfairfieldcounty.org",
    sourceName: "Visit Fairfield County",
    defaultLocation: "Fairfield County, OH",
    fallbackUrl: "https://visitfairfieldcounty.org/events/",
  },
  // Buckeye Lake region tourism site — markets, live music, races/rides
  {
    baseUrl: "https://escapetobuckeyelake.com",
    sourceName: "Escape to Buckeye Lake",
    defaultLocation: "Buckeye Lake, OH",
    fallbackUrl: "https://escapetobuckeyelake.com/events/",
  },
];

interface TribeVenue {
  venue?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
}

interface TribeEvent {
  id: number;
  title: string;
  description: string;
  start_date: string; // "2026-04-15 18:30:00" (site-local, Eastern)
  end_date: string;
  url: string;
  cost?: string;
  all_day: boolean;
  venue?: TribeVenue;
}

interface TribeResponse {
  events: TribeEvent[];
  next_rest_url?: string;
  total: number;
  total_pages: number;
}

const now = new Date();
const sixMonthsOut = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000);

function buildAddress(venue?: TribeVenue): string | undefined {
  if (!venue) return undefined;
  const parts = [venue.address, venue.city, venue.state, venue.zip].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}

/**
 * Parse "2026-04-15 18:30:00" (Eastern local time) into YYYY-MM-DD and HH:MM.
 * These timestamps are already Eastern — no conversion needed.
 */
function parseTribeDateTime(dt: string): { date: string; time: string | undefined } {
  if (!dt) return { date: "", time: undefined };
  const [datePart, timePart] = dt.split(" ");
  const time = timePart && timePart !== "00:00:00" ? timePart.slice(0, 5) : undefined;
  return { date: datePart, time };
}

async function scrapeTribeSite(site: TribeSiteConfig): Promise<RawEvent[]> {
  const events: RawEvent[] = [];
  const startDate = now.toISOString().split("T")[0];

  let page = 1;
  let totalPages = 1;

  do {
    const { data } = await axios.get<TribeResponse>(
      `${site.baseUrl}/wp-json/tribe/events/v1/events`,
      {
        params: {
          per_page: PER_PAGE,
          start_date: startDate,
          page,
        },
        headers: {
          "User-Agent": "GoOutAlready/1.0 (+https://gooutalready.com)",
          Accept: "application/json",
        },
        timeout: 15000,
      }
    );

    totalPages = data.total_pages ?? 1;

    for (const ev of data.events ?? []) {
      const { date, time: startTime } = parseTribeDateTime(ev.start_date);
      const { time: endTime } = parseTribeDateTime(ev.end_date);

      if (!date) continue;

      const eventDate = new Date(date);
      if (isNaN(eventDate.getTime())) continue;
      if (eventDate < now || eventDate > sixMonthsOut) continue;

      const venueName = ev.venue?.venue?.trim();
      const address = buildAddress(ev.venue);

      // Strip HTML from description
      const description = ev.description
        ? ev.description.replace(/<[^>]+>/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 500)
        : undefined;

      events.push({
        title: ev.title.trim(),
        description,
        date,
        startTime: ev.all_day ? undefined : startTime,
        endTime: ev.all_day ? undefined : endTime,
        locationName: venueName || site.defaultLocation,
        address,
        sourceUrl: ev.url || site.fallbackUrl,
        sourceName: site.sourceName,
      });
    }

    page++;
  } while (page <= totalPages);

  return events;
}

export async function scrapeTribeSites(): Promise<{ events: RawEvent[]; errors: string[] }> {
  const events: RawEvent[] = [];
  const errors: string[] = [];

  for (const site of TRIBE_SITES) {
    try {
      const found = await scrapeTribeSite(site);
      console.log(`[tribeEvents] ${site.sourceName}: ${found.length} events`);
      events.push(...found);
    } catch (err) {
      const msg = `[tribeEvents] Failed ${site.sourceName}: ${
        err instanceof Error ? err.message : String(err)
      }`;
      console.warn(msg);
      errors.push(msg);
    }

    // Be polite between sites
    await new Promise((r) => setTimeout(r, 400));
  }

  console.log(`[tribeEvents] Total: ${events.length} events (${errors.length} errors)`);
  return { events, errors };
}
