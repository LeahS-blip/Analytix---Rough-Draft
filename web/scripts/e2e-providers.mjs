// End-to-end check of every connector against scripts/mock-providers.mjs.
// Needs: the mock running, and the app running locally with the mock URLs in .env.local
// (see the top of mock-providers.mjs). Run: node scripts/e2e-providers.mjs [http://localhost:3000]
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

const APP = process.argv[2] || "http://localhost:3000";
let cookie = "";
async function call(path, body, method = body ? "POST" : "GET", headers = {}) {
  const r = await fetch(APP + path, {
    method,
    headers: { "content-type": "application/json", cookie, ...headers },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const set = r.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const text = await r.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { text }; }
  return { status: r.status, json };
}

const T = "local-test-token";
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const gaKey = JSON.stringify({ type: "service_account", client_email: "test@local.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });

const r0 = await call("/api/auth/signup", { email: `e2e-${Date.now()}@example.test`, password: "test-password-123" });
assert.equal(r0.status, 200, JSON.stringify(r0.json));

const cases = [
  { kind: "vercel", fields: { token: T }, minRows: 30 },
  { kind: "plausible", fields: { key: T, site: "leahbuilds.dev" }, minRows: 300 },
  { kind: "umami", fields: { apiKey: T }, minRows: 300 },
  { kind: "cloudflare", fields: { token: T }, minRows: 150 },
  { kind: "ga4", fields: { key: gaKey }, minRows: 300 },
  { kind: "github", fields: { token: T }, minRows: 14 },
];

const sites = {};
for (const c of cases) {
  const s = await call("/api/sites", { name: `${c.kind}.test` });
  sites[c.kind] = s.json.id;
  const t0 = Date.now();
  const opt = await call(`/api/connect/${c.kind}/options`, { fields: c.fields });
  assert.equal(opt.status, 200, `${c.kind} options: ${JSON.stringify(opt.json)}`);
  const choice = opt.json.choices[0]?.id ?? null;
  const con = await call(`/api/sites/${s.json.id}/sources`, { kind: c.kind, fields: c.fields, choice });
  assert.equal(con.status, 200, `${c.kind} connect: ${JSON.stringify(con.json)}`);
  assert.ok(con.json.first.ok, `${c.kind} first fetch: ${con.json.first.error}`);
  assert.ok(con.json.first.rows >= c.minRows, `${c.kind}: only ${con.json.first.rows} rows`);
  // a second run (the daily refetch) works too
  const again = await call(`/api/sources/${con.json.id}/run`, {});
  assert.equal(again.status, 200, `${c.kind} refetch: ${JSON.stringify(again.json)}`);
  console.log(`✓ ${c.kind.padEnd(10)} ${String(con.json.first.rows).padStart(4)} days, refetch ${again.json.rows}, ${Date.now() - t0} ms`);
}

// a site in Los Angeles time: Vercel days are fetched as LA days, ending on LA's today
{
  const s = await call("/api/sites", { name: "la.test", timezone: "America/Los_Angeles" });
  const opt = await call(`/api/connect/vercel/options`, { fields: { token: T } });
  const con = await call(`/api/sites/${s.json.id}/sources`, { kind: "vercel", fields: { token: T }, choice: opt.json.choices[0].id });
  assert.ok(con.json.first.ok, `LA vercel: ${con.json.first.error}`);
  assert.ok(con.json.first.rows >= 29, `LA vercel rows ${con.json.first.rows}`);
  const again = await call(`/api/sources/${con.json.id}/run`, {});
  assert.equal(again.status, 200, JSON.stringify(again.json));
  const laToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
  const days = (await (await fetch(`${APP}/api/sites/${s.json.id}/export?granularity=day`, { headers: { cookie } })).text()).trim().split("\n").slice(1).map((l) => l.split(",")[0]);
  assert.equal(days.at(-1), laToday, `last day ${days.at(-1)} vs LA today ${laToday}`);
  console.log(`✓ vercel LA  ${con.json.first.rows} local days, last = LA today (${laToday})`);
}

// wrong credentials give a readable error, not a crash
const bad = await call("/api/connect/plausible/options", { fields: { key: "nope", site: "x.dev" } });
assert.equal(bad.status, 200); // plausible has no list step
const badc = await call(`/api/sites/${sites.plausible}/sources`, { kind: "plausible", fields: { key: "nope", site: "leahbuilds.dev" } });
assert.equal(badc.status, 400);
assert.match(badc.json.error, /Plausible rejected the key/);
console.log("✓ bad key   →", badc.json.error.slice(0, 60) + "…");

// push API
const ps = await call("/api/sites", { name: "push.test" });
const push = await call(`/api/sites/${ps.json.id}/sources`, { kind: "push", fields: { label: "My script" } });
assert.equal(push.status, 200);
assert.match(push.json.key, /^ks_/);
const auth = { authorization: `Bearer ${push.json.key}` };
const day = (o) => new Date(Date.now() + o * 864e5).toISOString().slice(0, 10);
const rows = Array.from({ length: 40 }, (_, i) => ({ date: day(-40 + i), visitors: 50 + i, pageviews: 90 + i, bounce_rate: 45 - i / 4 }));
let r = await call("/api/ingest", { rows }, "POST", auth);
assert.equal(r.status, 200, JSON.stringify(r.json));
assert.equal(r.json.days, 40);
r = await call("/api/ingest", { visitors: 77, pages: [{ key: "/", visitors: 50, pageviews: 70 }], referrers: [{ key: "chatgpt.com", visitors: 9 }] }, "POST", auth);
assert.equal(r.status, 200, JSON.stringify(r.json));
assert.equal(r.json.details, 2);
r = await call("/api/ingest", { date: "bad", visitors: 1 }, "POST", auth);
assert.equal(r.status, 400);
r = await call("/api/ingest", { visitors: 1 }, "POST", { authorization: "Bearer ks_wrong" });
assert.equal(r.status, 401);
console.log("✓ push      41 days + details, bad date → 400, bad key → 401");

// more useful data: browsers / OS / campaigns, visit duration, Explore, exports
async function get(path) {
  const r = await fetch(APP + path, { headers: { cookie } });
  return { status: r.status, text: await r.text() };
}
const dims = JSON.parse((await get(`/api/sites/${sites.plausible}/explore`)).text).dims.map((d) => d.dimension).sort();
for (const d of ["browser", "os", "utmSource", "utmCampaign", "requestPath"]) assert.ok(dims.includes(d), `plausible missing ${d}: ${dims}`);
const vdims = JSON.parse((await get(`/api/sites/${sites.vercel}/explore`)).text).dims.map((d) => d.dimension);
assert.ok(vdims.includes("browser") && vdims.includes("utmCampaign"), `vercel dims: ${vdims}`);
const ghdims = JSON.parse((await get(`/api/sites/${sites.github}/explore`)).text).dims.map((d) => d.dimension);
assert.deepEqual(ghdims.sort(), ["referrerHostname", "requestPath"]);
const items = JSON.parse((await get(`/api/sites/${sites.plausible}/explore?dim=requestPath`)).text).items;
assert.ok(items.length >= 5 && items[0].pageviews > 0 && items[0].first, JSON.stringify(items[0]));
const hist = JSON.parse((await get(`/api/sites/${sites.plausible}/explore?dim=requestPath&key=${encodeURIComponent(items[0].key)}`)).text);
assert.ok(hist.blocks.length + hist.days.length >= 2, JSON.stringify(hist).slice(0, 200));
const camp = JSON.parse((await get(`/api/sites/${sites.plausible}/explore?dim=utmCampaign`)).text).items.map((i) => i.key);
assert.ok(camp.includes("launch-week") && camp.includes("(none)"), camp.join());
const csv = (await get(`/api/sites/${sites.plausible}/export?granularity=day`)).text.trim().split("\n");
assert.equal(csv[0], "date,visitors,page_views,bounce_rate,avg_visit_seconds");
assert.ok(/,\d+$/.test(csv.at(-2)), `no duration in ${csv.at(-2)}`);
const gacsv = (await get(`/api/sites/${sites.ga4}/export?granularity=day`)).text.trim().split("\n");
assert.ok(/,\d+$/.test(gacsv.at(-2)), `no GA duration in ${gacsv.at(-2)}`);
const bcsv = (await get(`/api/sites/${sites.plausible}/export?granularity=breakdowns`)).text.split("\n");
assert.equal(bcsv[0], "kind,from,to,name,visitors,page_views");
assert.ok(bcsv.some((l) => l.startsWith("browser,")), "no browser rows in breakdown export");
r = await call("/api/ingest", { date: day(-2), visitors: 60, avg_duration: 95, browsers: [{ key: "Firefox", visitors: 20 }], utm_campaigns: [{ key: "spring", visitors: 5 }] }, "POST", auth);
assert.equal(r.status, 200, JSON.stringify(r.json));
assert.equal(r.json.details, 2);
const pdims = JSON.parse((await get(`/api/sites/${ps.json.id}/explore`)).text).dims.map((d) => d.dimension);
assert.ok(pdims.includes("browser") && pdims.includes("utmCampaign"), pdims.join());
console.log("✓ new data  browsers/OS/campaigns kept, visit duration in exports, Explore lists + history, push extras");

// KeepStat's own script: visits, bounce rate, visit length; and next to Vercel, bounce rate only
{
  const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  const beacon = (key, ip, ua, t, u, r = null, k = undefined) =>
    fetch(APP + "/api/collect", { method: "POST", headers: { "content-type": "text/plain", "user-agent": ua, "x-forwarded-for": ip, "x-vercel-ip-country": "DE" }, body: JSON.stringify({ s: key, t, u, r, k }) });
  async function visitPattern(key) {
    // visitor A: two pages (not a bounce); B: one page on a phone (bounce); C: one page from Google with a campaign (bounce)
    for (const [ip, ua, path, ref] of [
      ["10.0.0.1", CHROME, "https://mysite.test/", null],
      ["10.0.0.1", CHROME, "https://mysite.test/pricing?x=1", "https://mysite.test/"],
      ["10.0.0.2", IPHONE, "https://mysite.test/", null],
      ["10.0.0.3", CHROME, "https://mysite.test/blog?utm_source=newsletter&utm_campaign=dec", "https://www.google.com/search?q=x"],
    ]) {
      const res = await beacon(key, ip, ua, "pageview", path, ref);
      assert.equal(res.status, 204);
    }
    assert.equal((await beacon(key, "10.0.0.9", "Googlebot/2.1 (+http://www.google.com/bot.html)", "pageview", "https://mysite.test/")).status, 204); // ignored
    assert.equal((await beacon("kp_doesnotexist_xxxxxxxxxx", "10.0.0.4", CHROME, "pageview", "https://mysite.test/")).status, 204); // ignored
    assert.equal((await beacon(key, "10.0.0.1", CHROME, "end", "https://mysite.test/pricing")).status, 204);
    // clicks: A clicks GitHub twice, B once; C downloads a file; an empty label and a bot are ignored
    for (const [ip, ua, k] of [
      ["10.0.0.1", CHROME, "Outbound: github.com"],
      ["10.0.0.1", CHROME, "Outbound: github.com"],
      ["10.0.0.2", IPHONE, "Outbound: github.com"],
      ["10.0.0.3", CHROME, "Download:\n guide.pdf"],
      ["10.0.0.3", CHROME, "   "],
      ["10.0.0.9", "Googlebot/2.1 (+http://www.google.com/bot.html)", "Outbound: github.com"],
    ]) assert.equal((await beacon(key, ip, ua, "click", "https://mysite.test/", null, k)).status, 204);
  }
  const clicksOf = async (siteId) =>
    JSON.parse((await get(`/api/sites/${siteId}/explore?dim=click`)).text).items.map((i) => [i.key, i.visitors, i.pageviews]).sort();
  const CLICKS = [["Download: guide.pdf", 1, 1], ["Outbound: github.com", 2, 3]];
  const todayUtc = new Date().toISOString().slice(0, 10);
  const lastRow = async (siteId) => {
    const lines = (await (await fetch(`${APP}/api/sites/${siteId}/export?granularity=day`, { headers: { cookie } })).text()).trim().split("\n");
    return lines.map((l) => l.split(",")).find((c) => c[0] === todayUtc);
  };

  // on its own: it measures everything
  const s1 = await call("/api/sites", { name: "script.test" });
  const sc = await call(`/api/sites/${s1.json.id}/sources`, { kind: "script" });
  assert.match(sc.json.key, /^kp_[A-Za-z0-9_-]{24}$/);
  const js = await (await fetch(APP + "/k.js")).text();
  assert.ok(js.includes("/api/collect") && js.includes("sendBeacon"), "k.js served");
  await visitPattern(sc.json.key);
  assert.equal((await call(`/api/sources/${sc.json.id}/run`, {})).status, 200);
  const row = await lastRow(s1.json.id);
  assert.deepEqual([row[1], row[2], row[3]], ["3", "4", "66.7"], `script day row: ${row}`); // 3 visitors, 4 views, 2 of 3 visits bounced
  const refs = JSON.parse((await get(`/api/sites/${s1.json.id}/explore?dim=referrerHostname`)).text).items.map((i) => i.key).sort();
  assert.deepEqual(refs, ["(direct)", "google.com"]);
  const pages = JSON.parse((await get(`/api/sites/${s1.json.id}/explore?dim=requestPath`)).text).items.map((i) => [i.key, i.pageviews]);
  assert.deepEqual(pages.sort(), [["/", 2], ["/blog", 1], ["/pricing", 1]]); // query strings dropped
  const devs = JSON.parse((await get(`/api/sites/${s1.json.id}/explore?dim=deviceType`)).text).items.map((i) => i.key).sort();
  assert.deepEqual(devs, ["desktop", "mobile"]);
  const camp = JSON.parse((await get(`/api/sites/${s1.json.id}/explore?dim=utmCampaign`)).text).items.map((i) => i.key);
  assert.ok(camp.includes("dec"), camp.join());
  const ctry = JSON.parse((await get(`/api/sites/${s1.json.id}/explore?dim=country`)).text).items.map((i) => i.key);
  assert.deepEqual(ctry, ["DE"]);
  assert.deepEqual(await clicksOf(s1.json.id), CLICKS); // people who clicked, clicks

  // next to Vercel: Vercel's visitors stay, the script adds bounce rate
  const s2 = await call("/api/sites", { name: "vercel-plus-script.test" });
  const vopt = await call(`/api/connect/vercel/options`, { fields: { token: T } });
  await call(`/api/sites/${s2.json.id}/sources`, { kind: "vercel", fields: { token: T }, choice: vopt.json.choices[0].id });
  const before = await lastRow(s2.json.id);
  const sc2 = await call(`/api/sites/${s2.json.id}/sources`, { kind: "script" });
  await visitPattern(sc2.json.key);
  await call(`/api/sources/${sc2.json.id}/run`, {});
  const after = await lastRow(s2.json.id);
  assert.equal(after[1], before[1], "Vercel's visitors must not be replaced by the script's");
  assert.equal(after[3], "66.7", `bounce from the script: ${after}`);
  assert.deepEqual(await clicksOf(s2.json.id), CLICKS, "clicks are kept next to Vercel too");
  // the dashboard page itself brings today's script numbers up to date
  assert.equal((await get(`/app/${s1.json.id}/overview`)).status, 200);
  console.log(`✓ script    3 visitors / 4 views / 66.7% bounce, bots + bad keys ignored, breakdowns, clicks; next to Vercel adds bounce + clicks only`);
}

// share links: public read-only page, no login, nothing private on it
{
  const anon = async (path) => { const res = await fetch(APP + path, { redirect: "manual" }); return { status: res.status, text: await res.text() }; };
  let sh = await call(`/api/sites/${sites.plausible}/share`, { enabled: true });
  assert.equal(sh.status, 200, JSON.stringify(sh.json));
  const tok = sh.json.token;
  assert.match(tok, /^[A-Za-z0-9_-]{24}$/);
  let page = await anon(`/share/${tok}`);
  assert.equal(page.status, 200);
  assert.ok(page.text.includes("plausible.test") && page.text.includes("noindex"), "shared page should name the site and be noindex");
  assert.ok(!page.text.includes("@example.test"), "owner email must not be on the shared page");
  assert.ok(!page.text.includes("Plausible · leahbuilds.dev"), "source labels must not be on the shared page");
  assert.ok(page.text.includes("blog/shipping-fast"), "breakdowns shown by default");
  sh = await call(`/api/sites/${sites.plausible}/share`, { breakdowns: false });
  assert.equal(sh.json.token, tok);
  page = await anon(`/share/${tok}`);
  assert.ok(!page.text.includes("blog/shipping-fast"), "breakdowns hidden when turned off");
  sh = await call(`/api/sites/${sites.plausible}/share`, { reset: true });
  assert.notEqual(sh.json.token, tok);
  assert.equal((await anon(`/share/${tok}`)).status, 404, "old link stops working after reset");
  assert.equal((await anon(`/share/${sh.json.token}`)).status, 200);
  sh = await call(`/api/sites/${sites.plausible}/share`, { enabled: false });
  assert.equal(sh.json.token, null);
  assert.equal((await anon(`/share/${tok}`)).status, 404);
  assert.equal((await anon(`/share/not-a-real-token-xxxxxxxxxx`)).status, 404);
  // someone else's account can't touch it
  const own = cookie;
  cookie = "";
  await call("/api/auth/signup", { email: `other-${Date.now()}@example.test`, password: "test-password-123" });
  const other = await call(`/api/sites/${sites.plausible}/share`, { enabled: true });
  assert.equal(other.status, 404, "another user must not be able to share this site");
  cookie = own;
  console.log("✓ sharing   public page (no login, no email/sources), breakdowns toggle, reset + off kill old links, owner-only");
}

console.log("\nsites:", JSON.stringify(sites), "push:", ps.json.id);
console.log("all provider checks passed");
