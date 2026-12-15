/**
 * KeepStat's own tracking script (public/k.js → POST /api/collect).
 *
 * Privacy: no cookies, nothing stored on the visitor's device, IPs never stored. A visitor is a
 * hash of (daily salt, site, IP, user agent); the salt changes every day and is never kept, so
 * the same person can't be followed across days. Raw visits are kept only a few days, then only
 * the daily totals and breakdowns remain.
 *
 * A visit: one visitor's page views with less than 30 minutes between them, within one day.
 * Bounce rate = visits with a single page view / all visits.
 */
import crypto from "node:crypto";
import { q, q1 } from "./db";
import { dailySalt } from "./secret";
import { upsertMetrics } from "./data";
import { validZone, zonedDay } from "./tz";

export type Hit = {
  type: "pageview" | "end" | "click";
  /** clicks only: what was clicked ("Outbound: github.com", "Download: guide.pdf", a data-keepstat label) */
  target?: string | null;
  url: string;
  referrer: string | null;
  ua: string;
  ip: string;
  country: string | null;
};

/** A click label from the script: one line of plain text, at most 100 characters. Null when unusable. */
export function clickLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  return s || null;
}

const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|embedly|pingdom|uptime|monitor|curl|wget|python|httpclient|axios|node-fetch|go-http/i;
export const isBot = (ua: string) => !ua || BOT.test(ua);

export function parseUa(ua: string) {
  const device = /iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua) ? "tablet" : /Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua) ? "mobile" : "desktop";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /Firefox\/|FxiOS/.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Other";
  const os = /Windows/.test(ua) ? "Windows" : /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /CrOS/.test(ua) ? "ChromeOS" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Other";
  return { device, browser, os };
}

/** Path only: no query string (it can hold personal data) and no fragment. */
export function cleanPath(u: URL) {
  return (u.pathname || "/").replace(/\/{2,}/g, "/").slice(0, 300) || "/";
}

export function referrerHost(ref: string | null, page: URL): string | null {
  if (!ref) return null;
  try {
    const r = new URL(ref);
    if (r.hostname === page.hostname) return null; // moving around the same site
    return r.hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** Record one beacon. Returns false when it was ignored (bot, bad URL). */
export async function recordHit(src: { site_id: number; timezone: string }, h: Hit): Promise<boolean> {
  if (isBot(h.ua)) return false;
  let page: URL;
  try {
    page = new URL(h.url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(page.protocol)) return false;
  const tz = validZone(src.timezone);
  const day = zonedDay(tz);
  const visitor = crypto.createHash("sha256").update(`${await dailySalt(day)}|${src.site_id}|${h.ip}|${h.ua}`).digest("hex").slice(0, 32);

  if (h.type === "end") {
    // leaving the page: only extends the current visit's length
    await q(
      `UPDATE visits SET last_at = now() WHERE id = (SELECT id FROM visits WHERE site_id = $1 AND visitor = $2 AND day = $3
         AND last_at > now() - interval '30 minutes' ORDER BY last_at DESC LIMIT 1)`,
      [src.site_id, visitor, day]
    );
    return true;
  }

  if (h.type === "click") {
    if (!h.target) return false;
    await q("INSERT INTO clicks (site_id, day, visitor, target, path) VALUES ($1, $2, $3, $4, $5)", [src.site_id, day, visitor, h.target, cleanPath(page)]);
    return true;
  }

  const path = cleanPath(page);
  const { device, browser, os } = parseUa(h.ua);
  const utm = (k: string) => page.searchParams.get(k)?.slice(0, 100) || null;
  await Promise.all([
    q(
      `WITH cur AS (
         UPDATE visits SET pageviews = pageviews + 1, last_at = now()
         WHERE id = (SELECT id FROM visits WHERE site_id = $1 AND visitor = $2 AND day = $3
                       AND last_at > now() - interval '30 minutes' ORDER BY last_at DESC LIMIT 1)
         RETURNING id)
       INSERT INTO visits (site_id, day, visitor, entry, referrer, country, device, browser, os, utm_source, utm_campaign)
       SELECT $1, $3, $2, $4, $5, $6, $7, $8, $9, $10, $11 WHERE NOT EXISTS (SELECT 1 FROM cur)`,
      [src.site_id, visitor, day, path, referrerHost(h.referrer, page), h.country, device, browser, os, utm("utm_source"), utm("utm_campaign")]
    ),
    q(
      `INSERT INTO page_hits (site_id, day, path, views) VALUES ($1, $2, $3, 1)
       ON CONFLICT (site_id, day, path) DO UPDATE SET views = page_hits.views + 1`,
      [src.site_id, day, path]
    ),
  ]);
  return true;
}

/**
 * Turn the raw visits for some days into the site's daily numbers and breakdowns.
 * With another source on the site (say Vercel), the script only adds what that source can't:
 * bounce rate and visit length; visitors, page views and breakdowns stay the other source's.
 */
export async function rollupScript(sourceId: number, siteId: number, days: string[]): Promise<{ days: number; visitors: number }> {
  const others = await q<{ kind: string }>(
    "SELECT kind FROM sources WHERE site_id = $1 AND active AND kind NOT IN ('script', 'push') AND id <> $2",
    [siteId, sourceId]
  );
  const extrasOnly = others.length > 0;
  // clicks come only from the script, so they're kept whatever other sources the site has
  for (const day of days) await rollupClicks(siteId, day);
  // Plausible and GA4 report their own bounce rate and visit length: theirs win, the script adds nothing
  if (others.some((o) => o.kind === "plausible" || o.kind === "ga4")) return { days: 0, visitors: 0 };
  let total = 0, done = 0;
  for (const day of days) {
    const m = await q1<{ visitors: number; pageviews: number; visits: number; bounces: number; dur: number | null }>(
      `SELECT COUNT(DISTINCT visitor)::int AS visitors, COALESCE(SUM(pageviews), 0)::int AS pageviews, COUNT(*)::int AS visits,
              (COUNT(*) FILTER (WHERE pageviews = 1))::int AS bounces,
              AVG(EXTRACT(EPOCH FROM (last_at - started_at)))::float8 AS dur
       FROM visits WHERE site_id = $1 AND day = $2`,
      [siteId, day]
    );
    if (!m || !m.visits) continue;
    done++;
    total += m.visitors;
    await upsertMetrics(
      siteId,
      "day",
      [{
        date: day,
        visitors: extrasOnly ? null : m.visitors,
        pageviews: extrasOnly ? null : m.pageviews,
        bounce_rate: Math.round((m.bounces / m.visits) * 1000) / 10,
        avg_duration: m.dur == null ? null : Math.round(m.dur),
      }],
      `script:${sourceId}`
    );
    if (extrasOnly) continue;
    // breakdowns for the day, rebuilt from scratch each time (today keeps changing)
    await q("DELETE FROM breakdowns WHERE site_id = $1 AND date_from = $2 AND date_to = $2 AND dimension NOT IN ('spikeReferrer', 'click', 'clickRate')", [siteId, day]);
    await q(
      `INSERT INTO breakdowns (site_id, dimension, date_from, date_to, key, visitors, pageviews)
       SELECT $1, d.dim, $2, $2, d.key, d.v, d.p FROM (
         SELECT 'referrerHostname' AS dim, COALESCE(referrer, '(direct)') AS key, COUNT(DISTINCT visitor)::int AS v, SUM(pageviews)::int AS p FROM visits WHERE site_id = $1 AND day = $2 GROUP BY 2
         UNION ALL SELECT 'country', COALESCE(country, '(unknown)'), COUNT(DISTINCT visitor)::int, SUM(pageviews)::int FROM visits WHERE site_id = $1 AND day = $2 GROUP BY 2
         UNION ALL SELECT 'deviceType', device, COUNT(DISTINCT visitor)::int, SUM(pageviews)::int FROM visits WHERE site_id = $1 AND day = $2 GROUP BY 2
         UNION ALL SELECT 'browser', browser, COUNT(DISTINCT visitor)::int, SUM(pageviews)::int FROM visits WHERE site_id = $1 AND day = $2 GROUP BY 2
         UNION ALL SELECT 'os', os, COUNT(DISTINCT visitor)::int, SUM(pageviews)::int FROM visits WHERE site_id = $1 AND day = $2 GROUP BY 2
         UNION ALL SELECT 'utmSource', COALESCE(utm_source, '(none)'), COUNT(DISTINCT visitor)::int, SUM(pageviews)::int FROM visits WHERE site_id = $1 AND day = $2 GROUP BY 2
         UNION ALL SELECT 'utmCampaign', COALESCE(utm_campaign, '(none)'), COUNT(DISTINCT visitor)::int, SUM(pageviews)::int FROM visits WHERE site_id = $1 AND day = $2 GROUP BY 2
         UNION ALL SELECT 'requestPath', path, views, views FROM page_hits WHERE site_id = $1 AND day = $2
       ) d WHERE d.key IS NOT NULL`,
      [siteId, day]
    );
  }
  return { days: done, visitors: total };
}

/**
 * A day's clicks as the "click" breakdown: visitors = people who clicked it, pageviews = clicks.
 * Also one "clickRate" row (key "all"): visitors = people who clicked anything tracked,
 * pageviews = people the script saw that day. That's the click rate's numerator and denominator,
 * kept because the raw rows that could tell them apart are deleted after a few days.
 * Rebuilt from the raw clicks each time, like the other script breakdowns.
 */
async function rollupClicks(siteId: number, day: string) {
  await q("DELETE FROM breakdowns WHERE site_id = $1 AND date_from = $2 AND date_to = $2 AND dimension IN ('click', 'clickRate')", [siteId, day]);
  await q(
    `INSERT INTO breakdowns (site_id, dimension, date_from, date_to, key, visitors, pageviews)
     SELECT $1, 'click', $2, $2, target, COUNT(DISTINCT visitor)::int, COUNT(*)::int
     FROM clicks WHERE site_id = $1 AND day = $2 GROUP BY target`,
    [siteId, day]
  );
  await q(
    `INSERT INTO breakdowns (site_id, dimension, date_from, date_to, key, visitors, pageviews)
     SELECT $1, 'clickRate', $2, $2, 'all',
            (SELECT COUNT(DISTINCT c.visitor) FROM clicks c WHERE c.site_id = $1 AND c.day = $2
               AND EXISTS (SELECT 1 FROM visits v WHERE v.site_id = $1 AND v.day = $2 AND v.visitor = c.visitor))::int,
            seen.n
     FROM (SELECT COUNT(DISTINCT visitor)::int AS n FROM visits WHERE site_id = $1 AND day = $2) seen
     WHERE seen.n > 0`,
    [siteId, day]
  );
}

/** Today and yesterday in the site's zone: the days that can still change. */
export function openDays(timezone: string) {
  const tz = validZone(timezone);
  return [zonedDay(tz, -1), zonedDay(tz, 0)];
}

/** Raw visits are only needed until their day is final; the totals live on in metrics. */
export async function pruneRawVisits() {
  await q("DELETE FROM visits WHERE started_at < now() - interval '4 days'");
  await q("DELETE FROM page_hits WHERE day < to_char(now() - interval '4 days', 'YYYY-MM-DD')");
  await q("DELETE FROM clicks WHERE at < now() - interval '4 days'");
}

/** Bring a site's script numbers up to date (cheap: two days). Used when its dashboard opens. */
export async function refreshScriptSources(siteId: number, timezone: string) {
  const srcs = await q<{ id: number }>("SELECT id FROM sources WHERE site_id = $1 AND kind = 'script' AND active", [siteId]);
  for (const s of srcs) await rollupScript(s.id, siteId, openDays(timezone));
}
