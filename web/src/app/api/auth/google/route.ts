import { NextResponse } from "next/server";
import { GOOGLE_COOKIE, googleConfig, pkce, redirectUri } from "@/lib/google";

/** GET /api/auth/google → off to Google's account picker. */
export async function GET(req: Request) {
  const cfg = googleConfig();
  if (!cfg) return NextResponse.redirect(new URL("/login?error=google_off", req.url));
  const { verifier, challenge, state } = pkce();
  const url = new URL(cfg.authUrl);
  url.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri(req),
    response_type: "code",
    scope: "openid email",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  const res = NextResponse.redirect(url);
  // ties the callback to this browser: Google sends the state back, the verifier proves the code is ours
  res.cookies.set(GOOGLE_COOKIE, `${state}.${verifier}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth/google",
    maxAge: 600,
  });
  return res;
}
