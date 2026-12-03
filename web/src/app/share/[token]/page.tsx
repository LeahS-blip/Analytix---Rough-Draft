import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { breakdownSummary, dailyMetrics, getSharedSite, listSources, monthlyMetrics, type BreakdownSummary, type SourceRow } from "@/lib/data";
import { SharedDashboard } from "@/components/SharedDashboard";
import { refreshScriptSources } from "@/lib/collect";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

// Shared pages are for the people given the link, not for search engines.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const site = await getSharedSite((await params).token);
  return {
    title: site ? `${site.name} · analytics` : "Not found",
    robots: { index: false, follow: false },
  };
}

const EMPTY: BreakdownSummary = { from: null, to: null, dims: {}, topReferrerByDay: {}, newReferrers: [] };

export default async function SharePage({ params }: Props) {
  const site = await getSharedSite((await params).token);
  if (!site) notFound();
  await refreshScriptSources(site.id, site.timezone);

  const [daily, monthly, sources, breakdown] = await Promise.all([
    dailyMetrics(site.id),
    monthlyMetrics(site.id),
    listSources(site.id),
    site.share_breakdowns === false ? Promise.resolve(EMPTY) : breakdownSummary(site.id),
  ]);

  // Only what the charts and insights need: never labels, errors, tokens or the owner's email.
  const publicSources: SourceRow[] = sources.map((s, i) => ({
    id: i + 1,
    site_id: 0,
    kind: s.kind,
    label: "",
    active: s.active,
    last_success_at: null,
    last_error: null,
    created_at: "",
    max_days: s.max_days ?? null,
  }));
  const plain = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  return (
    <SharedDashboard
      site={{ id: 0, name: site.name, timezone: site.timezone }}
      daily={plain(daily)}
      monthly={plain(monthly)}
      sources={publicSources}
      breakdown={plain(breakdown)}
    />
  );
}
