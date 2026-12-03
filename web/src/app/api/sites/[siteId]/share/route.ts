import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { apiUser } from "@/lib/auth";
import { body, handle, int } from "@/lib/api";
import { getSite } from "@/lib/data";
import { q } from "@/lib/db";

type Ctx = { params: Promise<{ siteId: string }> };

const newToken = () => randomBytes(18).toString("base64url"); // 24 characters, unguessable

/**
 * POST { enabled?, breakdowns?, reset? } → { token, breakdowns }
 * enabled: turn the public link on (keeps the existing one) or off (deletes it, so old links stop working)
 * breakdowns: whether the shared page shows pages, referrers, countries and devices
 * reset: replace the link with a new one (the old one stops working)
 */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  const user = await apiUser();
  const site = await getSite(user.id, int((await ctx.params).siteId));
  const p = await body<{ enabled?: boolean; breakdowns?: boolean; reset?: boolean }>(req);

  let token = site.share_token ?? null;
  if (p.enabled === false) token = null;
  else if (p.reset || (p.enabled && !token)) token = newToken();
  const breakdowns = typeof p.breakdowns === "boolean" ? p.breakdowns : site.share_breakdowns ?? true;

  await q("UPDATE sites SET share_token = $1, share_breakdowns = $2 WHERE id = $3", [token, breakdowns, site.id]);
  return NextResponse.json({ token, breakdowns });
});
