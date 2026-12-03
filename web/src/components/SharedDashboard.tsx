"use client";

import Link from "next/link";
import { useState } from "react";
import type { BreakdownSummary, MetricRow, MonthRow, Site, SourceRow } from "@/lib/data";
import { applyTheme, isDark } from "./Dashboard";
import { LogoMark } from "./Logo";
import { monthLabel } from "./client";
import { RANGES, setZone, type Range } from "./stats";
import { OverviewView, TrendsView } from "./viewsData";

export type SharedProps = {
  site: Pick<Site, "id" | "name" | "timezone">;
  daily: MetricRow[];
  monthly: MonthRow[];
  sources: SourceRow[];
  breakdown: BreakdownSummary;
};

/**
 * The public, read-only dashboard behind a share link: Overview and Trends only.
 * No account, no settings, no source details, nothing that changes anything.
 */
export function SharedDashboard(p: SharedProps) {
  setZone(p.site.timezone);
  const [tab, setTab] = useState<"overview" | "trends">("overview");
  const [range, setRange] = useState<Range>("all");
  // the views expect the owner's dashboard props; fill the owner-only ones with nothing
  const vp = {
    ...p,
    site: { ...p.site, user_id: 0, auto_snapshot: false, created_at: "" },
    view: tab,
    user: { email: "" },
    sites: [],
    snapshots: [],
  };
  const since = p.monthly[0]?.month;

  return (
    <div className="share-page">
      <header className="share-top">
        <div className="share-id">
          <span className="site-av" aria-hidden="true">{p.site.name.slice(0, 1).toUpperCase()}</span>
          <div>
            <h1>{p.site.name}</h1>
            <div className="share-sub">Shared analytics{since ? ` · history since ${monthLabel(since)}` : ""}</div>
          </div>
        </div>
        <div className="tb-right">
          <div className="ranges" role="group" aria-label="View">
            <button aria-pressed={tab === "overview"} onClick={() => setTab("overview")}>Overview</button>
            <button aria-pressed={tab === "trends"} onClick={() => setTab("trends")}>Trends</button>
          </div>
          <div className="ranges" role="group" aria-label="Date range">
            {RANGES.map((r) => (
              <button key={r.key} aria-pressed={range === r.key} onClick={() => setRange(r.key)}>{r.label}</button>
            ))}
          </div>
          <button className="icon-btn" aria-label="Toggle theme" title="Toggle theme" onClick={() => applyTheme(isDark() ? "light" : "dark")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="4.2" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" /></svg>
          </button>
        </div>
      </header>

      <main className="content share-content" key={tab}>
        {tab === "overview" ? <OverviewView {...vp} range={range} shared /> : <TrendsView {...vp} range={range} shared />}
        <footer className="share-foot">
          <Link href="/" className="share-brand">
            <LogoMark />
            <span className="wordmark">Keep<span className="wm-accent">Stat</span></span>
          </Link>
          <span>Keeps every day of your analytics, after your provider forgets them.</span>
          <Link href="/signup" className="btn sm">Keep your own stats</Link>
        </footer>
      </main>
    </div>
  );
}
