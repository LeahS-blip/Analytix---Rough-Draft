import { q1 } from "@/lib/db";
import { clickLabel, recordHit } from "@/lib/collect";

/**
 * Beacons from the tracking script (public/k.js). Sent as text/plain so browsers don't need a
 * CORS preflight; always answers 204 quickly, and never says whether a key exists.
 * Body: { "s": "<site key>", "t": "pageview" | "end" | "click", "u": location.href, "r": document.referrer,
 *         "k": "<what was clicked>" (clicks only) }
 */
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
const done = () => new Response(null, { status: 204, headers: CORS });

export async function OPTIONS() {
  return done();
}

export async function POST(req: Request) {
  try {
    const text = (await req.text()).slice(0, 4000);
    const b = JSON.parse(text) as { s?: unknown; t?: unknown; u?: unknown; r?: unknown; k?: unknown };
    if (typeof b.s !== "string" || !/^kp_[A-Za-z0-9_-]{16,40}$/.test(b.s) || typeof b.u !== "string") return done();
    const target = b.t === "click" ? clickLabel(b.k) : null;
    if (b.t === "click" && !target) return done();
    const src = await q1<{ id: number; site_id: number; timezone: string }>(
      `SELECT src.id, src.site_id, s.timezone FROM sources src JOIN sites s ON s.id = src.site_id
       WHERE src.public_key = $1 AND src.kind = 'script' AND src.active`,
      [b.s]
    );
    if (!src) return done();
    const h = req.headers;
    await recordHit(src, {
      type: target ? "click" : b.t === "end" ? "end" : "pageview",
      target,
      url: b.u.slice(0, 2000),
      referrer: typeof b.r === "string" ? b.r.slice(0, 1000) : null,
      ua: h.get("user-agent") || "",
      // the visitor's IP is only used, together with the daily salt, to make an anonymous hash
      ip: (h.get("x-forwarded-for") || "").split(",")[0].trim() || h.get("x-real-ip") || "",
      country: (h.get("x-vercel-ip-country") || "").toUpperCase().slice(0, 2) || null,
    });
  } catch (e) {
    console.error("[keepstat] collect", e);
  }
  return done();
}
