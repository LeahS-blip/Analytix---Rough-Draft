// Days are the site's local days, like the provider's own dashboard. Run: node scripts/test-timezone.mjs
import assert from "node:assert/strict";
const { zonedMidnight, zonedDay, zonedRange, eachDay } = await import("../src/lib/tz.ts");

// --- the time-zone helpers ---
assert.equal(new Date(zonedMidnight("2026-12-02", "America/Los_Angeles")).toISOString(), "2026-12-02T08:00:00.000Z"); // PST, UTC-8
assert.equal(new Date(zonedMidnight("2026-07-02", "America/Los_Angeles")).toISOString(), "2026-07-02T07:00:00.000Z"); // PDT, UTC-7
assert.equal(new Date(zonedMidnight("2026-11-01", "America/Los_Angeles")).toISOString(), "2026-11-01T07:00:00.000Z"); // DST ends that day
assert.equal(new Date(zonedMidnight("2026-12-02", "Asia/Tokyo")).toISOString(), "2026-12-01T15:00:00.000Z");
assert.equal(new Date(zonedMidnight("2026-12-02", "UTC")).toISOString(), "2026-12-02T00:00:00.000Z");
// 02:00 UTC on Dec 2 is still Dec 1 in Los Angeles
assert.equal(zonedDay("America/Los_Angeles", 0, Date.parse("2026-12-02T02:00:00Z")), "2026-12-01");
assert.equal(zonedDay("Asia/Tokyo", -1, Date.parse("2026-12-02T20:00:00Z")), "2026-12-02");
const [a, b] = zonedRange("2026-11-01", "2026-11-01", "America/Los_Angeles");
assert.equal((b + 1 - a) / 36e5, 25); // the day DST ends has 25 hours
assert.deepEqual(eachDay("2026-11-29", "2026-12-02"), ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);

// --- Vercel: per-local-day counts from a stand-in that answers like the real API ---
// Visits at known instants; the stand-in counts the ones inside [since, until] (ms) per device.
const visits = [
  "2026-11-30T05:00:00Z", // Nov 29 in LA (21:00), Nov 30 in UTC
  "2026-11-30T20:00:00Z", // Nov 30 in both
  "2026-12-01T03:00:00Z", // Nov 30 in LA (19:00), Dec 1 in UTC
  "2026-12-01T18:00:00Z", // Dec 1 in both
  "2026-12-01T18:30:00Z", // Dec 1 in both (mobile)
].map(Date.parse);
const calls = [];
globalThis.fetch = async (url) => {
  const u = new URL(url);
  calls.push(Object.fromEntries(u.searchParams));
  const since = Number(u.searchParams.get("since")), until = Number(u.searchParams.get("until"));
  if (u.searchParams.get("by") === "deviceType") {
    const inside = visits.filter((t) => t >= since && t <= until);
    const mobile = inside.filter((t) => t === Date.parse("2026-12-01T18:30:00Z")).length;
    const data = [{ deviceType: "desktop", visitors: inside.length - mobile, pageviews: (inside.length - mobile) * 2 }];
    if (mobile) data.push({ deviceType: "mobile", visitors: mobile, pageviews: mobile * 2 });
    return new Response(JSON.stringify({ data }), { status: 200 });
  }
  return new Response(JSON.stringify({ data: [] }), { status: 200 });
};
const { fetchDaily } = await import("../src/lib/vercel.ts");
const realNow = Date.now;
Date.now = () => Date.parse("2026-12-02T10:00:00Z"); // Dec 2, 02:00 in LA
try {
  const r = await fetchDaily({ token: "t", projectId: "p", projectName: "p", tz: "America/Los_Angeles" }, "2026-11-29", "2026-12-01");
  assert.deepEqual(
    r.points.map((p) => [p.date, p.visitors, p.pageviews]),
    [["2026-11-29", 1, 2], ["2026-11-30", 2, 4], ["2026-12-01", 2, 4]] // LA days, devices added up
  );
  // each request covers exactly one LA day, midnight to midnight
  const nov30 = calls.find((c) => Number(c.since) === Date.parse("2026-11-30T08:00:00Z"));
  assert.ok(nov30 && Number(nov30.until) === Date.parse("2026-12-01T08:00:00Z") - 1, JSON.stringify(calls[1]));
} finally {
  Date.now = realNow;
}

// --- the plan-limit shrink also works for zones ahead of UTC (one more day off) ---
const { fetchRecentDaysWith } = await import("../src/lib/vercel.ts");
let tries = [];
const fake = {
  fetchDaily: async (_cfg, since) => {
    tries.push(since);
    if (tries.length < 3) throw Object.assign(new Error("Invalid request: the hobby plan only grants access to the latest 31 days of data."), { status: 400 });
    return { points: [], raw: null };
  },
  planLimitDays: (e) => (/latest (\d+) days/.exec(e.message) ? 31 : null),
};
const res = await fetchRecentDaysWith(fake, { tz: "Asia/Tokyo" }, 35);
assert.equal(res.days, 29);
assert.equal(tries.length, 3);
console.log("time zones: all checks passed");
