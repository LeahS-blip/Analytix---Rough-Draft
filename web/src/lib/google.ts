/**
 * "Continue with Google": OAuth 2.0 authorization code flow with PKCE, OpenID Connect ID token.
 * On only when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set.
 * The redirect URI to register in Google Cloud is <site>/api/auth/google/callback.
 * KEEPSTAT_GOOGLE_AUTH_URL / KEEPSTAT_GOOGLE_TOKEN_URL point at scripts/mock-providers.mjs in tests.
 */
import crypto from "node:crypto";

export const GOOGLE_COOKIE = "ax_google";

export function googleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    authUrl: process.env.KEEPSTAT_GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: process.env.KEEPSTAT_GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token",
  };
}

export const googleEnabled = () => googleConfig() !== null;

export const redirectUri = (req: Request) => new URL("/api/auth/google/callback", req.url).toString();

export function pkce() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge, state: crypto.randomBytes(16).toString("base64url") };
}

export type GoogleIdentity = { sub: string; email: string };

/**
 * Trade the code for an ID token and read who signed in. The token comes straight from Google's
 * token endpoint over TLS, so (as OpenID Connect allows) its claims are checked rather than its signature.
 */
export async function exchangeCode(req: Request, code: string, verifier: string): Promise<GoogleIdentity> {
  const cfg = googleConfig();
  if (!cfg) throw new Error("Google sign-in is not set up");
  const res = await fetch(cfg.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri(req),
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { id_token?: string; error?: string };
  if (!res.ok || !body.id_token) throw new Error(`Google token exchange failed: ${body.error || res.status}`);
  const claims = JSON.parse(Buffer.from(body.id_token.split(".")[1] ?? "", "base64url").toString()) as {
    iss?: string; aud?: string; exp?: number; sub?: string; email?: string; email_verified?: boolean | string;
  };
  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") throw new Error("ID token: wrong issuer");
  if (claims.aud !== cfg.clientId) throw new Error("ID token: wrong audience");
  if (!claims.exp || claims.exp * 1000 < Date.now()) throw new Error("ID token: expired");
  if (!claims.sub || !claims.email) throw new Error("ID token: no account or email");
  if (claims.email_verified !== true && claims.email_verified !== "true") throw new UnverifiedEmail();
  return { sub: claims.sub, email: claims.email.trim().toLowerCase() };
}

export class UnverifiedEmail extends Error {}
