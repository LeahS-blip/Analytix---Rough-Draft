import { q, q1 } from "./db";
import { HttpError } from "./auth";

export type Site = {
  id: number;
  user_id: number;
  name: string;
  timezone: string;
  auto_snapshot: boolean;
  created_at: string;
  /** set when the site has a public read-only link (/share/<token>) */
  share_token?: string | null;
  share_breakdowns?: boolean;
};

export type MetricRow = {
  date: string; // YYYY-MM-DD (day) or YYYY-MM-01 (month)
  visitors: number | null;
  pageviews: number | null;
  bounce_rate: number | null;
  /** average visit length in seconds, when the source reports it */
  avg_duration?: number | null;
};

export type MonthRow = MetricRow & { month: string; days: number; granularity: "day" | "month" };

export type SourceRow = {
  id: number;
  site_id: number;
  kind: string;
  label: string;
  active: boolean;
  last_success_at: string | null;
  last_error: string | null;
  created_at: string;
  max_days?: number | null; // how many days the provider lets us read (Vercel Hobby: 30)
  public_key?: string | null; // tracking script key (public: it sits in the site's HTML)
};

export type SnapshotRow = {
  id: number;
  kind: string;
  label: string;
  status: string;
  rows: number;
  range_from: string | null;
  range_to: string | null;
  visitors: number | null;
  error: string | null;
  created_at: string;
};

/* ---------------- sites ---------------- */

export async function listSites(userId: number): Promise<(Site & { sources: number; first_date: string | null })[]> {
  return q(
    `SELECT s.*,
       (SELECT COUNT(*)::int FROM sources WHERE site_id = s.id) AS sources,
       (SELECT MIN(date) FROM metrics WHERE site_id = s.id) AS first_date
     FROM sites s WHERE user_id = $1 ORDER BY s.id`,
    [userId]
  );
}

export async function getSite(userId: number, siteId: number): Promise<Site> {
  const s = await q1<Site>("SELECT * FROM sites WHERE id = $1 AND user_id = $2", [siteId, userId]);
  if (!s) throw new HttpError(404, "Site not found");
  return s;
}

/** The site behind a public share link, or null when the link is wrong or was turned off. */
export async function getSharedSite(token: string): Promise<Site | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  return (await q1<Site>("SELECT * FROM sites WHERE share_token = $1", [token])) ?? null;
}

export async function createSite(userId: number, name: string, timezone = "UTC"): Promise<number> {
  const r = await q1<{ id: number }>(
    "INSERT INTO sites (user_id, name, timezone) VALUES ($1, $2, $3) RETURNING id",
    [userId, name, timezone]
  );
  return r!.id;
}

export async function updateSite(siteId: number, p: { name?: string; timezone?: string; auto_snapshot?: boolean }) {
  await q(
    `UPDATE sites SET name = COALESCE($2, name), timezone = COALESCE($3, timezone),
       auto_snapshot = COALESCE($4, auto_snapshot) WHERE id = $1`,
    [siteId, p.name ?? null, p.timezone ?? null, p.auto_snapshot ?? null]
  );
}

export async function deleteSite(siteId: number) {
  await q("DELETE FROM sites WHERE id = $1", [siteId]);
}

/* ---------------- metrics ---------------- */

/** Bulk upsert in one statement per 1,000 rows, so imports don't make a round trip per row. */
export async function upsertMetrics(
  siteId: number,
  granularity: "day" | "month",
  rows: MetricRow[],
  origin: string
): Promise<number> {
  for (let i = 0; i < rows.length; i += 1000) {
    const chunk = rows.slice(i, i + 1000);
    await q(
      `INSERT INTO metrics (site_id, granularity, date, visitors, pageviews, bounce_rate, avg_duration, origin, updated_at)
       SELECT $1, $2, t.d, t.v, t.p, t.b, t.s, $3, now()
       FROM unnest($4::text[], $5::int[], $6::int[], $7::float8[], $8::float8[]) AS t(d, v, p, b, s)
       ON CONFLICT (site_id, granularity, date) DO UPDATE SET
         visitors = COALESCE(EXCLUDED.visitors, metrics.visitors),
         pageviews = COALESCE(EXCLUDED.pageviews, metrics.pageviews),
         bounce_rate = COALESCE(EXCLUDED.bounce_rate, metrics.bounce_rate),
         avg_duration = COALESCE(EXCLUDED.avg_duration, metrics.avg_duration),
         origin = EXCLUDED.origin,
         updated_at = EXCLUDED.updated_at`,
      [
        siteId,
        granularity,
        origin,
        chunk.map((r) => r.date),
        chunk.map((r) => (r.visitors == null ? null : Math.round(r.visitors))),
        chunk.map((r) => (r.pageviews == null ? null : Math.round(r.pageviews))),
        chunk.map((r) => r.bounce_rate),
        chunk.map((r) => (r.avg_duration == null || !Number.isFinite(r.avg_duration) ? null : r.avg_duration)),
      ]
    );
  }
  return rows.length;
}

export async function dailyMetrics(siteId: number): Promise<MetricRow[]> {
  return q(
    "SELECT date, visitors, pageviews, bounce_rate, avg_duration FROM metrics WHERE site_id = $1 AND granularity = 'day' ORDER BY date",
    [siteId]
  );
}

/**
 * Monthly totals. Months with daily data are summed from days (sum of daily
 * visitors); months that only have an imported monthly total use that total.
 */
export async function monthlyMetrics(siteId: number): Promise<MonthRow[]> {
  const [days, months] = await Promise.all([
    q<{ month: string; visitors: number | null; pageviews: number | null; bounce_rate: number | null; avg_duration: number | null; days: number }>(
      `SELECT substr(date,1,7) AS month, SUM(visitors)::int AS visitors, SUM(pageviews)::int AS pageviews,
              AVG(bounce_rate)::float8 AS bounce_rate, AVG(avg_duration)::float8 AS avg_duration, COUNT(*)::int AS days
       FROM metrics WHERE site_id = $1 AND granularity = 'day' GROUP BY 1`,
      [siteId]
    ),
    q<{ month: string; visitors: number | null; pageviews: number | null; bounce_rate: number | null }>(
      `SELECT substr(date,1,7) AS month, visitors, pageviews, bounce_rate
       FROM metrics WHERE site_id = $1 AND granularity = 'month'`,
      [siteId]
    ),
  ]);

  const map = new Map<string, MonthRow>();
  for (const m of months) map.set(m.month, { ...m, date: m.month + "-01", days: 0, granularity: "month" });
  for (const d of days) {
    const existing = map.get(d.month);
    // Prefer a full imported monthly total over a partial set of days.
    if (existing && existing.visitors != null && d.days < daysInMonth(d.month)) {
      existing.days = d.days;
      continue;
    }
    map.set(d.month, { ...d, date: d.month + "-01", granularity: "day" });
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/* ---------------- sources & snapshots ---------------- */

export async function listSources(siteId: number): Promise<SourceRow[]> {
  return q(
    "SELECT id, site_id, kind, label, active, last_success_at, last_error, created_at, max_days, public_key FROM sources WHERE site_id = $1 ORDER BY id",
    [siteId]
  );
}

export async function getSourceForUser(userId: number, sourceId: number) {
  const s = await q1<SourceRow & { config_enc: string }>(
    "SELECT src.* FROM sources src JOIN sites s ON s.id = src.site_id WHERE src.id = $1 AND s.user_id = $2",
    [sourceId, userId]
  );
  if (!s) throw new HttpError(404, "Source not found");
  return s;
}

export async function listSnapshots(siteId: number, limit = 50): Promise<SnapshotRow[]> {
  return q(
    `SELECT id, kind, label, status, rows, range_from, range_to, visitors, error, created_at
     FROM snapshots WHERE site_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
    [siteId, limit]
  );
}

export async function recordSnapshot(p: {
  siteId: number;
  sourceId?: number | null;
  kind: string;
  label: string;
  status: "ok" | "error";
  rows?: number;
  rangeFrom?: string | null;
  rangeTo?: string | null;
  visitors?: number | null;
  error?: string | null;
  raw?: string | null;
}) {
  await q(
    `INSERT INTO snapshots (site_id, source_id, kind, label, status, rows, range_from, range_to, visitors, error, raw)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      p.siteId,
      p.sourceId ?? null,
      p.kind,
      p.label,
      p.status,
      p.rows ?? 0,
      p.rangeFrom ?? null,
      p.rangeTo ?? null,
      p.visitors ?? null,
      p.error ?? null,
      p.raw ?? null,
    ]
  );
}

/* ---------------- breakdowns (pages, referrers, countries, devices) ---------------- */

export type BreakdownItem = { key: string; visitors: number; pageviews: number };
export type BreakdownSummary = {
  from: string | null; // first day with details
  to: string | null;
  dims: Record<string, { all: BreakdownItem[]; recent: BreakdownItem[]; prior: BreakdownItem[] }>;
  /** per day: the referrer that sent the most visitors (ignores direct traffic), with its share of the day */
  topReferrerByDay: Record<string, { key: string; share: number }>;
  /** referrers first seen in the last 30 days, when there's at least 30 days of history before that */
  newReferrers: { key: string; visitors: number; first: string }[];
};

const isoDaysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

/* ---------------- explore: every kept item, and one item's history ---------------- */

export type ExploreItem = {
  key: string;
  visitors: number;
  pageviews: number;
  v30: number;
  pv30: number;
  vPrior: number;
  pvPrior: number;
  first: string;
  last: string;
  days: number; // days it appeared in a daily breakdown
};

export async function exploreDims(siteId: number): Promise<{ dimension: string; items: number; from: string; to: string }[]> {
  return q(
    `SELECT dimension, COUNT(DISTINCT key)::int AS items, MIN(date_from) AS "from", MAX(date_to) AS "to"
     FROM breakdowns WHERE site_id = $1 AND dimension NOT IN ('spikeReferrer', 'clickRate') GROUP BY dimension`,
    [siteId]
  );
}

export async function exploreItems(siteId: number, dim: string): Promise<ExploreItem[]> {
  return q(
    `SELECT key,
            COALESCE(SUM(visitors), 0)::int AS visitors, COALESCE(SUM(pageviews), 0)::int AS pageviews,
            COALESCE(SUM(visitors) FILTER (WHERE date_from >= $3), 0)::int AS v30,
            COALESCE(SUM(pageviews) FILTER (WHERE date_from >= $3), 0)::int AS pv30,
            COALESCE(SUM(visitors) FILTER (WHERE date_from >= $4 AND date_to < $3), 0)::int AS "vPrior",
            COALESCE(SUM(pageviews) FILTER (WHERE date_from >= $4 AND date_to < $3), 0)::int AS "pvPrior",
            MIN(date_from) AS first, MAX(date_to) AS last,
            (COUNT(DISTINCT date_from) FILTER (WHERE date_from = date_to))::int AS days
     FROM breakdowns WHERE site_id = $1 AND dimension = $2 AND key <> 'Others'
     GROUP BY key ORDER BY 2 DESC, 3 DESC LIMIT 500`,
    [siteId, dim, isoDaysAgo(30), isoDaysAgo(60)]
  );
}

export type ExploreHistory = {
  /** one row per day the item was in that day's breakdown */
  days: { date: string; visitors: number | null; pageviews: number | null; share: number | null }[];
  /** multi-day blocks (the first backfill, GitHub's 14-day windows) that can't be split into days */
  blocks: { from: string; to: string; visitors: number | null; pageviews: number | null }[];
  /** days that have a daily breakdown at all, so a missing day means "not in the top list", not "no data" */
  coveredFrom: string | null;
};

export async function exploreHistory(siteId: number, dim: string, key: string): Promise<ExploreHistory> {
  const [rows, cover] = await Promise.all([
    q<{ date_from: string; date_to: string; visitors: number | null; pageviews: number | null; total: number | null }>(
      `SELECT b.date_from, b.date_to, b.visitors, b.pageviews,
              (SELECT SUM(x.visitors) FROM breakdowns x WHERE x.site_id = b.site_id AND x.dimension = b.dimension
                 AND x.date_from = b.date_from AND x.date_to = b.date_to)::int AS total
       FROM breakdowns b WHERE b.site_id = $1 AND b.dimension = $2 AND b.key = $3 ORDER BY b.date_from`,
      [siteId, dim, key]
    ),
    q1<{ d: string | null }>(
      "SELECT MIN(date_from) AS d FROM breakdowns WHERE site_id = $1 AND dimension = $2 AND date_from = date_to",
      [siteId, dim]
    ),
  ]);
  return {
    days: rows
      .filter((r) => r.date_from === r.date_to)
      .map((r) => ({ date: r.date_from, visitors: r.visitors, pageviews: r.pageviews, share: r.total && r.visitors != null ? r.visitors / r.total : null })),
    blocks: rows.filter((r) => r.date_from !== r.date_to).map((r) => ({ from: r.date_from, to: r.date_to, visitors: r.visitors, pageviews: r.pageviews })),
    coveredFrom: cover?.d ?? null,
  };
}

export async function breakdownSummary(siteId: number): Promise<BreakdownSummary> {
  const recentFrom = isoDaysAgo(30);
  const priorFrom = isoDaysAgo(60);
  const [rows, refs, span, fresh] = await Promise.all([
    q<{ dimension: string; key: string; v_all: number; pv_all: number; v_recent: number | null; pv_recent: number | null; v_prior: number | null; pv_prior: number | null }>(
      `SELECT dimension, key,
              SUM(visitors)::int AS v_all, SUM(pageviews)::int AS pv_all,
              (SUM(visitors) FILTER (WHERE date_from >= $2))::int AS v_recent,
              (SUM(pageviews) FILTER (WHERE date_from >= $2))::int AS pv_recent,
              (SUM(visitors) FILTER (WHERE date_from >= $3 AND date_to < $2))::int AS v_prior,
              (SUM(pageviews) FILTER (WHERE date_from >= $3 AND date_to < $2))::int AS pv_prior
       FROM breakdowns WHERE site_id = $1 GROUP BY 1, 2`,
      [siteId, recentFrom, priorFrom]
    ),
    q<{ day: string; key: string; visitors: number; total: number }>(
      `SELECT DISTINCT ON (day) day, key, visitors, total FROM (
         SELECT date_from AS day, key, visitors,
                SUM(visitors) OVER (PARTITION BY date_from)::int AS total
         FROM breakdowns
         WHERE site_id = $1 AND dimension IN ('referrerHostname', 'spikeReferrer') AND date_from = date_to
       ) t
       WHERE key NOT IN ('(direct)', 'Others')
       ORDER BY day, visitors DESC`,
      [siteId]
    ),
    q1<{ from: string | null; to: string | null }>(
      `SELECT MIN(date_from) AS "from", MAX(date_to) AS "to" FROM breakdowns WHERE site_id = $1`,
      [siteId]
    ),
    q<{ key: string; visitors: number; first: string }>(
      `SELECT key, SUM(visitors)::int AS visitors, MIN(date_from) AS first
       FROM breakdowns WHERE site_id = $1 AND dimension = 'referrerHostname' AND key NOT IN ('(direct)', 'Others')
         AND (SELECT MIN(date_from) FROM breakdowns WHERE site_id = $1) <= $3
       GROUP BY key HAVING MIN(date_from) >= $2
       ORDER BY 2 DESC LIMIT 5`,
      [siteId, recentFrom, priorFrom]
    ),
  ]);

  const dims: BreakdownSummary["dims"] = {};
  const top = (items: BreakdownItem[]) => items.filter((i) => i.visitors > 0 || i.pageviews > 0).sort((a, b) => b.pageviews - a.pageviews || b.visitors - a.visitors).slice(0, 40);
  for (const d of new Set(rows.map((r) => r.dimension))) {
    const rs = rows.filter((r) => r.dimension === d);
    dims[d] = {
      all: top(rs.map((r) => ({ key: r.key, visitors: r.v_all ?? 0, pageviews: r.pv_all ?? 0 }))),
      recent: top(rs.map((r) => ({ key: r.key, visitors: r.v_recent ?? 0, pageviews: r.pv_recent ?? 0 }))),
      prior: rs.map((r) => ({ key: r.key, visitors: r.v_prior ?? 0, pageviews: r.pv_prior ?? 0 })).filter((i) => i.pageviews > 0),
    };
  }
  const topReferrerByDay: BreakdownSummary["topReferrerByDay"] = {};
  for (const r of refs) if (r.total > 0) topReferrerByDay[r.day] = { key: r.key, share: r.visitors / r.total };
  return { from: span?.from ?? null, to: span?.to ?? null, dims, topReferrerByDay, newReferrers: fresh };
}
