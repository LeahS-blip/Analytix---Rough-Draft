"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { DashProps } from "./Dashboard";
import { useUi } from "./Dashboard";
import { CoverageGrid, LineChart, Sparkline } from "./charts";
import { fmt, monthFull, monthLabel } from "./client";
import { buildSeries, byTheNumbers, CHANNEL_ORDER, channels, daysAgo, duration, insights, isRate, kpis, shiftMonth, weekdayProfile, type Channel, type Insight, type Metric, type Range } from "./stats";

const RANGE_TEXT: Record<Range, string> = { "30d": "last 30 days", "6m": "last 6 months", "1y": "last 12 months", all: "all time" };

function EmptyState({ siteId }: { siteId: number }) {
  const { openAddSource } = useUi();
  return (
    <div className="card empty">
      <h3>Nothing kept yet</h3>
      <p>
        Connect Vercel, Plausible, Umami, Cloudflare, Google Analytics, GitHub or your own script to start daily snapshots (and
        backfill whatever the provider still remembers), or drop in a CSV / JSON export to bring in older history right now.
      </p>
      <div className="actions">
        <button className="btn primary" onClick={openAddSource}>Add a source</button>
        <Link className="btn" href={`/app/${siteId}/import`}>Import a file</Link>
      </div>
    </div>
  );
}

function YoyToggle({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return (
    <button className="toggle-yoy" aria-pressed={on} onClick={() => set(!on)}>
      <span className="switch" /> Compare to last year
    </button>
  );
}

/* ---------------- overview ---------------- */

/** On a public share page there's nothing to set up, so an empty site just says so. */
function SharedEmpty() {
  return (
    <div className="card empty">
      <h3>No numbers here yet</h3>
      <p>This site hasn&apos;t kept any history yet. Check back later.</p>
    </div>
  );
}

const METRICS: { key: Metric; label: string; noun: string; format: (v: number) => string; axis?: (v: number) => string; lowerIsBetter?: boolean }[] = [
  { key: "visitors", label: "Visitors", noun: "visitors", format: (v) => `${fmt(v)} visitors` },
  { key: "pageviews", label: "Page views", noun: "page views", format: (v) => `${fmt(v)} views` },
  { key: "bounce_rate", label: "Bounce rate", noun: "bounce rate", format: (v) => `${v.toFixed(1)}% bounce`, axis: (v) => `${v}%`, lowerIsBetter: true },
  { key: "avg_duration", label: "Visit length", noun: "visit length", format: (v) => `${duration(v)} per visit`, axis: (v) => duration(v) },
];

export function OverviewView({ site, daily, monthly, sources, breakdown, range, shared }: DashProps & { range: Range; shared?: boolean }) {
  const [yoy, setYoy] = useState(false);
  const [metric, setMetric] = useState<Metric>("visitors");
  // only offer what this site has data for
  const available = METRICS.filter((m) => m.key === "visitors" || daily.some((d) => d[m.key] != null) || monthly.some((d) => d[m.key] != null));
  const mi = METRICS.find((m) => m.key === metric)!;
  const series = useMemo(() => buildSeries(range, daily, monthly, metric), [range, daily, monthly, metric]);
  const hasScript = sources.some((s) => s.kind === "script" && s.active);
  const { kpis: tiles, basis } = useMemo(() => kpis(daily, monthly, hasScript, breakdown.dims.clickRate), [daily, monthly, hasScript, breakdown]);
  const ui = useUi() as ReturnType<typeof useUi> | null; // no UI context on public share pages
  const coverage = useMemo(() => new Map(daily.map((d) => [d.date, d.visitors])), [daily]);
  const found = useMemo(() => insights(daily, sources, breakdown), [daily, sources, breakdown]);

  if (!monthly.length) return shared ? <SharedEmpty /> : <EmptyState siteId={site.id} />;

  const rate = isRate(metric);
  const windowVals = series.values.filter((v): v is number => v != null);
  // counts add up over the range; rates (bounce, visit length) are averaged
  const total = rate
    ? windowVals.length ? windowVals.reduce((a, b) => a + b, 0) / windowVals.length : 0
    : windowVals.reduce((a, b) => a + b, 0) + (series.partial?.value ?? 0);
  const better = (a: number, b: number) => (mi.lowerIsBetter ? a < b : a > b);
  const bestIdx = series.values.reduce<number>((bi, v, i) => (v != null && (bi < 0 || better(v, series.values[bi] ?? 0)) ? i : bi), -1);
  const prevVals = series.prev.filter((v): v is number => v != null);
  const prevTotal = rate ? (prevVals.length ? prevVals.reduce((a, b) => a + b, 0) / prevVals.length : 0) : prevVals.reduce((a, b) => a + b, 0);
  const prevComparable = series.prev.every((p, i) => (series.values[i] == null) === (p == null)) && prevTotal > 0;
  const lineTotal = rate ? total : total - (series.partial?.value ?? 0);
  const yoyPct = prevComparable ? Math.round(((lineTotal - prevTotal) / prevTotal) * 100) : null;
  const show = (v: number) => (metric === "bounce_rate" ? `${v.toFixed(1)}%` : metric === "avg_duration" ? duration(v) : fmt(v));

  const covWeeks = 18;
  const covDays = covWeeks * 7;
  const covSince = daysAgo(covDays);
  const covCount = [...coverage.keys()].filter((d) => d > covSince).length;
  const firstDay = daily[0]?.date;
  const covDenominator = firstDay ? Math.min(covDays, Math.ceil((Date.now() - Date.parse(firstDay)) / 864e5) + 1) : covDays;

  return (
    <>
      <div className={tiles.length === 5 ? "kpis five" : "kpis"}>
        {tiles.map((k) => {
          const good = k.delta == null ? null : k.goodWhenUp ? k.delta >= 0 : k.delta <= 0;
          return (
            <div className="kpi" key={k.label}>
              <div className="k-top">
                <span className="k-lbl">{k.label}</span>
                {k.delta != null && Number.isFinite(k.delta) && (
                  <span className={`k-delta ${good ? "up" : "down"}`}>
                    {k.delta >= 0 ? "▲" : "▼"} {Math.abs(k.delta).toFixed(1)}%
                  </span>
                )}
              </div>
              <div className="k-val tnum">{k.value}</div>
              <Sparkline values={k.spark} />
              <div className="k-foot">{k.foot}</div>
              {k.action === "addScript" && !shared && ui && (
                <button className="btn sm" style={{ marginTop: 8 }} onClick={ui.openAddScript}>Add the KeepStat script</button>
              )}
            </div>
          );
        })}
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h3>{mi.label} — full history kept</h3>
            <div className="sub">
              {series.granularity === "month"
                ? `Monthly ${rate ? "averages" : "totals"} (${RANGE_TEXT[range]})`
                : range === "30d"
                  ? `Daily ${mi.noun}, last 30 days`
                  : `Daily ${mi.noun} since ${series.labels[0]} · monthly ${rate ? "averages" : "totals"} appear once you've kept a few months`}
              {sources.some((s) => s.kind !== "script" && s.kind !== "push") ? " · your provider only shows a rolling window" : ""}
            </div>
          </div>
          <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap" }}>
            {available.length > 1 && (
              <div className="ranges" role="group" aria-label="What to chart">
                {available.map((m) => (
                  <button key={m.key} aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>{m.label}</button>
                ))}
              </div>
            )}
            <YoyToggle on={yoy} set={setYoy} />
            <div className="legend">
              <span><i className="lg-line" style={{ borderColor: "var(--accent)" }} /> This period</span>
              {yoy && <span><i className="lg-line" style={{ borderColor: "var(--ghost)", borderTopStyle: "dashed" }} /> Year before</span>}
            </div>
          </div>
        </div>
        <div className="maininfo">
          <span className="big tnum">{show(total)}</span>
          <span className="cmp">
            {rate ? `average ${mi.noun}` : `${mi.noun} kept`}, {RANGE_TEXT[range]}
            {yoyPct != null && (
              <> · <b className={(yoyPct >= 0) !== !!mi.lowerIsBetter ? "up" : ""}>{yoyPct >= 0 ? "▲" : "▼"} {Math.abs(yoyPct)}%</b> year over year</>
            )}
          </span>
          {bestIdx >= 0 && (
            <span className="cmp">
              best {series.granularity === "day" ? "day" : "month"} <b>{series.labels[bestIdx]}</b> · {show(series.values[bestIdx]!)}
            </span>
          )}
          {series.partial && (
            <span
              className="so-far"
              title={series.granularity === "day" ? "Today isn't over, so it's left off the line" : "This month isn't over, so it's left off the line"}
            >
              {series.partial.label} so far · <b>{show(series.partial.value)}</b>
              {series.granularity === "month" && <> · {series.partial.days} day{series.partial.days === 1 ? "" : "s"}</>}
            </span>
          )}
        </div>
        {windowVals.length ? (
          <LineChart
            labels={series.labels}
            values={series.values}
            prev={yoy ? series.prev : undefined}
            edgeAt={sources.some((s) => s.kind !== "script" && s.kind !== "push") ? series.edgeAt : null}
            label={`${mi.label}, ${RANGE_TEXT[range]}`}
            format={mi.format}
            axis={mi.axis}
          />
        ) : (
          <div className="chart-empty">
            {series.partial ? "Only today so far: the line starts once a full day is kept." : range === "all" ? "No data yet." : "No data in this range — try “All”."}
          </div>
        )}
      </div>

      <div className="row2">
        <div className="card">
          <div className="card-head">
            <div>
              <h3>What your history says</h3>
              <div className="sub">Worked out from every day you&apos;ve kept · KPIs above use the {basis}</div>
            </div>
          </div>
          {found.length ? <InsightList items={found} /> : <Highlights monthly={monthly} />}
          {found.length < 3 && (
            <p className="muted small" style={{ marginTop: 12 }}>
              More appear as your history grows: weekday patterns after three weeks, month-on-month pace once last month is kept.
            </p>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <div>
              <h3>Snapshot coverage</h3>
              <div className="sub">Each square is a day · last {covWeeks} weeks</div>
            </div>
            <span className="mono" style={{ fontSize: 12, color: "var(--accent)" }}>
              {daily.length ? `${Math.round((covCount / Math.max(1, covDenominator)) * 100)}% complete` : "no daily data"}
            </span>
          </div>
          <div className="cov">
            <CoverageGrid weeks={covWeeks} byDate={coverage} />
            <div className="cov-foot">
              <span>{covCount} of {Math.min(covDays, covDenominator)} days kept</span>
              <span className="cov-legend">
                <i style={{ background: "var(--ghost-wash)", border: "1px solid var(--line)" }} /> none{" "}
                <i style={{ background: "var(--accent)", opacity: 0.3 }} />
                <i style={{ background: "var(--accent)", opacity: 0.55 }} />
                <i style={{ background: "var(--accent)" }} /> busiest
              </span>
            </div>
          </div>
        </div>
      </div>

      {(!shared || breakdown.from) && <BreakdownCard breakdown={breakdown} siteId={site.id} shared={shared} />}
    </>
  );
}

function Highlights({ monthly }: { monthly: DashProps["monthly"] }) {
  const withV = monthly.filter((m) => m.visitors != null);
  if (!withV.length) return <p className="muted small">No visitor numbers yet.</p>;
  const best = withV.reduce((a, b) => ((b.visitors ?? 0) > (a.visitors ?? 0) ? b : a));
  let jump: { m: string; pct: number } | null = null;
  for (let i = 1; i < withV.length; i++) {
    const a = withV[i - 1], b = withV[i];
    if (shiftMonth(a.month, 1) !== b.month || !a.visitors) continue;
    const pct = ((b.visitors! - a.visitors) / a.visitors) * 100;
    if (!jump || pct > jump.pct) jump = { m: b.month, pct };
  }
  const lifetime = withV.reduce((a, m) => a + (m.visitors ?? 0), 0);
  const items = [
    { t: `${fmt(lifetime)} lifetime visitors kept`, d: `${monthFull(withV[0].month)} → ${monthFull(withV.at(-1)!.month)}` },
    { t: `Best month: ${monthFull(best.month)}`, d: `${fmt(best.visitors)} visitors` },
    ...(jump && jump.pct > 0 ? [{ t: `Biggest jump: ${monthFull(jump.m)}`, d: `+${Math.round(jump.pct)}% over the month before` }] : []),
  ];
  return (
    <ol className="mstone">
      {items.map((i) => (
        <li key={i.t}>
          <span className="dot" />
          <div className="mt">{i.t}</div>
          <div className="md">{i.d}</div>
        </li>
      ))}
    </ol>
  );
}

/* ---------------- trends ---------------- */

export function TrendsView({ site, daily, monthly, range, shared }: DashProps & { range: Range; shared?: boolean }) {
  const [yoy, setYoy] = useState(false);
  const series = useMemo(() => buildSeries(range, daily, monthly), [range, daily, monthly]);
  if (!monthly.length) return shared ? <SharedEmpty /> : <EmptyState siteId={site.id} />;
  const byMonth = new Map(monthly.map((m) => [m.month, m.visitors]));
  const rows = monthly
    .filter((m) => byMonth.get(shiftMonth(m.month, -12)) != null && m.visitors != null)
    .map((m) => ({ month: m.month, cur: m.visitors!, prev: byMonth.get(shiftMonth(m.month, -12))! }))
    .reverse();

  return (
    <>
      <p className="view-intro">Your full kept history. Use the range control above to zoom, and toggle the prior-year overlay to compare like-for-like.</p>
      <NumbersCard daily={daily} monthly={monthly} />
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Visitors over time</h3>
            <div className="sub">{monthly.length} month{monthly.length === 1 ? "" : "s"} kept · showing {RANGE_TEXT[range]}</div>
          </div>
          <YoyToggle on={yoy} set={setYoy} />
        </div>
        <LineChart labels={series.labels} values={series.values} prev={yoy ? series.prev : undefined} height={320} label="Visitors trend" />
      </div>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>This month vs. same month last year</h3>
            <div className="sub">Year-over-year change by month</div>
          </div>
        </div>
        {rows.length ? (
          <table>
            <thead>
              <tr><th>Month</th><th className="num">This year</th><th className="num">Last year</th><th className="num">Change</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const chg = Math.round(((r.cur - r.prev) / r.prev) * 100);
                return (
                  <tr key={r.month}>
                    <td>{monthLabel(r.month)}</td>
                    <td className="num">{fmt(r.cur)}</td>
                    <td className="num">{fmt(r.prev)}</td>
                    <td className={`num trend ${chg >= 0 ? "up" : "down"}`}>{chg >= 0 ? "▲ " : "▼ "}{Math.abs(chg)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="muted small">Year-over-year comparisons appear once you&apos;ve kept the same month in two different years.</p>
        )}
      </div>
    </>
  );
}

/* ---------------- history table ---------------- */

type SortKey = "month" | "visitors" | "pageviews" | "bounce_rate";

export function HistoryView({ site, monthly, daily }: DashProps) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "month", dir: -1 });
  if (!monthly.length) return <EmptyState siteId={site.id} />;
  const rows = [...monthly].sort((a, b) => {
    const x = a[sort.key], y = b[sort.key];
    if (typeof x === "string" && typeof y === "string") return sort.dir * x.localeCompare(y);
    return sort.dir * (((x as number | null) ?? -Infinity) - ((y as number | null) ?? -Infinity));
  });
  const th = (key: SortKey, label: string, num = true) => (
    <th
      className={`sortable${num ? " num" : ""}`}
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : key === "month" ? -1 : -1 }))}
      aria-sort={sort.key === key ? (sort.dir > 0 ? "ascending" : "descending") : "none"}
    >
      {label} <span className="arw">{sort.key === key ? (sort.dir > 0 ? "↑" : "↓") : "↕"}</span>
    </th>
  );
  return (
    <>
      <p className="view-intro">Every month you&apos;ve preserved, in one place. Click a column header to sort — then export the whole thing.</p>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Monthly history</h3>
            <div className="sub">
              {monthly.length} months · {monthLabel(monthly[0].month)} – {monthLabel(monthly.at(-1)!.month)} · {daily.length} days of daily detail
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <a className="btn sm" href={`/api/sites/${site.id}/export?granularity=month`}>Export monthly CSV</a>
            <a className="btn sm" href={`/api/sites/${site.id}/export?granularity=day`}>Export daily CSV</a>
          </div>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                {th("month", "Month", false)}
                {th("visitors", "Visitors")}
                {th("pageviews", "Page views")}
                {th("bounce_rate", "Bounce")}
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.month}>
                  <td>{monthLabel(r.month)}</td>
                  <td className="num">{fmt(r.visitors)}</td>
                  <td className="num">{fmt(r.pageviews)}</td>
                  <td className="num">{r.bounce_rate == null ? "—" : r.bounce_rate.toFixed(1) + "%"}</td>
                  <td className="mono faint small">{r.granularity === "day" ? `${r.days} day${r.days === 1 ? "" : "s"}` : "monthly total"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/* ---------------- insights + breakdowns ---------------- */

const INSIGHT_TAG: Record<Insight["kind"], string> = {
  kept: "kept",
  spike: "spike",
  momentum: "this week",
  pace: "this month",
  weekday: "pattern",
  record: "record",
  rising: "pages",
  source: "referrers",
  ai: "AI",
  channel: "channels",
  newref: "new source",
  projection: "forecast",
  yoy: "vs last year",
  streak: "streak",
  bounce: "engagement",
  engagement: "engagement",
  growth: "record",
};

function InsightList({ items }: { items: Insight[] }) {
  return (
    <ul className="insights">
      {items.slice(0, 8).map((i) => (
        <li key={i.title} className={`ins ins-${i.kind}`}>
          <span className="ins-tag">{INSIGHT_TAG[i.kind]}</span>
          <div>
            <div className="ins-t">{i.title}</div>
            <div className="ins-d">{i.detail}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

const DIM_INFO: { key: string; title: string; metric: "pageviews" | "visitors"; unit: string; extra?: boolean }[] = [
  { key: "requestPath", title: "Top pages", metric: "pageviews", unit: "views" },
  { key: "referrerHostname", title: "Referrers", metric: "visitors", unit: "visitors" },
  { key: "country", title: "Countries", metric: "visitors", unit: "visitors" },
  { key: "deviceType", title: "Devices", metric: "visitors", unit: "visitors" },
  // shown only when the source provides them
  { key: "browser", title: "Browsers", metric: "visitors", unit: "visitors", extra: true },
  { key: "os", title: "Operating systems", metric: "visitors", unit: "visitors", extra: true },
  { key: "utmSource", title: "Campaign sources", metric: "visitors", unit: "visitors", extra: true },
  { key: "utmCampaign", title: "Campaigns", metric: "visitors", unit: "visitors", extra: true },
  // from KeepStat's script: links out, downloads, data-keepstat labels (pageviews holds the click count)
  { key: "click", title: "Clicks", metric: "pageviews", unit: "clicks", extra: true },
];

let regionNames: Intl.DisplayNames | null = null;
export function prettyKey(dim: string, key: string) {
  if (key === "Others") return "Everything else";
  if (dim === "country" && /^[A-Z]{2}$/.test(key)) {
    try {
      regionNames ??= new Intl.DisplayNames(["en"], { type: "region" });
      return regionNames.of(key) ?? key;
    } catch {
      return key;
    }
  }
  if (key === "(none)") return dim.startsWith("utm") ? "No campaign" : key;
  if (dim === "deviceType" || dim === "browser" || dim === "os") return key.charAt(0).toUpperCase() + key.slice(1);
  return key;
}

function BreakdownCard({ breakdown, siteId, shared }: { breakdown: DashProps["breakdown"]; siteId: number; shared?: boolean }) {
  const [scope, setScope] = useState<"recent" | "all">("recent");
  const has = !!breakdown.from;
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h3>Where your visitors came from</h3>
          <div className="sub">
            {has
              ? `Kept since ${new Date(breakdown.from + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })} · your provider only shows its own window`
              : "Top pages, referrers, countries and devices"}
          </div>
        </div>
        {has && (
          <div className="ranges" role="group" aria-label="Breakdown period">
            <button aria-pressed={scope === "recent"} onClick={() => setScope("recent")}>Last 30 days</button>
            <button aria-pressed={scope === "all"} onClick={() => setScope("all")}>All kept</button>
          </div>
        )}
      </div>
      {!has ? (
        <p className="muted small" style={{ margin: "8px 0 0" }}>
          These start filling in with your next snapshot (press <b>Fetch now</b> on Sources to start right away). From then on
          KeepStat saves them every day, so you&apos;ll still have them after your provider stops showing them. CSV imports don&apos;t include them.
        </p>
      ) : (
        <>
        <ChannelBar items={breakdown.dims.referrerHostname?.[scope] ?? []} />
        <div className="bd-grid">
          {DIM_INFO.filter((d) => !d.extra || (breakdown.dims[d.key]?.all ?? []).some((i) => i.key !== "(none)" && i.key !== "(unknown)" && i.visitors > 0)).map((d) => {
            const items = (breakdown.dims[d.key]?.[scope] ?? []).filter((i) => i[d.metric] > 0).slice(0, 6);
            const total = (breakdown.dims[d.key]?.[scope] ?? []).reduce((s, i) => s + i[d.metric], 0);
            const max = Math.max(1, ...items.map((i) => i[d.metric]));
            return (
              <div key={d.key} className="bd">
                <div className="bd-h">
                  <span>{d.title}</span>
                  <span className="faint">{d.unit}</span>
                </div>
                {items.length ? (
                  <ol>
                    {items.map((i) => (
                      <li key={i.key} title={i.key}>
                        <span className="bd-bar" style={{ width: `${(i[d.metric] / max) * 100}%` }} />
                        <span className="bd-k">{prettyKey(d.key, i.key)}</span>
                        <span className="bd-v">{fmt(i[d.metric])}</span>
                        <span className="bd-p">{total ? `${Math.round((i[d.metric] / total) * 100)}%` : ""}</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="muted small">Nothing in this period yet.</p>
                )}
              </div>
            );
          })}
        </div>
        {!shared && (
          <p className="small" style={{ margin: "14px 0 0" }}>
            <Link href={`/app/${siteId}/explore`} className="ex-link">See every one, with its full history, in Explore →</Link>
          </p>
        )}
        </>
      )}
    </div>
  );
}

const CHANNEL_COLOR: Record<Channel, string> = {
  Direct: "var(--ink)",
  Search: "var(--accent)",
  Social: "#3A7BD5",
  "AI assistants": "#8E5BD9",
  Email: "#2B9348",
  Referral: "var(--ghost)",
};

function ChannelBar({ items }: { items: { key: string; visitors: number }[] }) {
  const ch = channels(items).filter((c) => c.visitors > 0);
  const total = ch.reduce((s, c) => s + c.visitors, 0);
  if (!total) return null;
  const sorted = CHANNEL_ORDER.map((n) => ch.find((c) => c.channel === n)).filter(Boolean) as typeof ch;
  return (
    <div className="chan" aria-label="Visitors by channel">
      <div className="chan-bar">
        {sorted.map((c) => (
          <span key={c.channel} title={`${c.channel}: ${fmt(c.visitors)} (top: ${c.top})`} style={{ width: `${(c.visitors / total) * 100}%`, background: CHANNEL_COLOR[c.channel] }} />
        ))}
      </div>
      <div className="chan-leg">
        {sorted.map((c) => (
          <span key={c.channel} title={`Top: ${c.top}`}>
            <i style={{ background: CHANNEL_COLOR[c.channel] }} />
            {c.channel}
            <b>{Math.round((c.visitors / total) * 100) || "<1"}%</b>
          </span>
        ))}
      </div>
    </div>
  );
}

function NumbersCard({ daily, monthly }: { daily: DashProps["daily"]; monthly: DashProps["monthly"] }) {
  const stats = useMemo(() => byTheNumbers(daily, monthly), [daily, monthly]);
  const week = useMemo(() => weekdayProfile(daily), [daily]);
  if (!stats.length) return null;
  const max = week ? Math.max(1, ...week.map((w) => w.value)) : 1;
  return (
    <>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>By the numbers</h3>
            <div className="sub">From every day you&apos;ve kept, not just the provider&apos;s window</div>
          </div>
        </div>
        <div className="nums">
          {stats.map((s) => (
            <div className="num-cell" key={s.label}>
              <div className="nl">{s.label}</div>
              <div className="nv">{s.value}</div>
              <div className="nf">{s.foot}</div>
            </div>
          ))}
        </div>
      </div>
      {week && (
        <div className="card">
          <div className="card-head">
            <div>
              <h3>Your week</h3>
              <div className="sub">Typical visitors by weekday (median, last 12 weeks), so one viral day doesn&apos;t skew it</div>
            </div>
          </div>
          <div className="wk">
            {week.map((w) => (
              <div key={w.label}>
                <span className="wv">{fmt(w.value)}</span>
                <span className={`bar${w.value === max ? " top" : ""}`} style={{ height: `${(w.value / max) * 100}%` }} />
                <span className="wl">{w.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
