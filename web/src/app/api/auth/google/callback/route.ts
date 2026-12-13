import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { q, q1 } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { exchangeCode, GOOGLE_COOKIE, UnverifiedEmail } from "@/lib/google";

/** Accounts made with Google have no password; this never matches one (see verifyPassword). */
const NO_PASSWORD = "google";

/**
 * GET /api/auth/google/callback?code=…&state=… (Google sends the browser here).
 * Signs in the account linked to this Google account; otherwise the account with the same
 * (Google-verified) email, which gets linked; otherwise makes a new account.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const fail = (why: string) => NextResponse.redirect(new URL(`/login?error=${why}`, req.url));
  const jar = await cookies();
  const [state, verifier] = (jar.get(GOOGLE_COOKIE)?.value ?? "").split(".");
  jar.set(GOOGLE_COOKIE, "", { path: "/api/auth/google", maxAge: 0 });

  if (u.searchParams.get("error")) return fail("google_cancelled");
  const code = u.searchParams.get("code");
  if (!code || !state || !verifier || u.searchParams.get("state") !== state) return fail("google_expired");

  try {
    const g = await exchangeCode(req, code, verifier);
    let user = await q1<{ id: number }>("SELECT id FROM users WHERE google_sub = $1", [g.sub]);
    if (!user) {
      user = await q1<{ id: number }>(
        "UPDATE users SET google_sub = $1 WHERE email = $2 AND google_sub IS NULL RETURNING id",
        [g.sub, g.email]
      );
    }
    if (!user) {
      if (await q1("SELECT 1 FROM users WHERE email = $1", [g.email])) return fail("google_other"); // linked to a different Google account
      [user] = await q<{ id: number }>(
        "INSERT INTO users (email, password_hash, google_sub) VALUES ($1, $2, $3) RETURNING id",
        [g.email, NO_PASSWORD, g.sub]
      );
    }
    await createSession(user.id);
    return NextResponse.redirect(new URL("/app", req.url));
  } catch (e) {
    if (e instanceof UnverifiedEmail) return fail("google_unverified");
    console.error("[keepstat] google sign-in", e);
    return fail("google_failed");
  }
}
