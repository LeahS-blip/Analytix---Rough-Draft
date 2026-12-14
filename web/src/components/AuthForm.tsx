"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LogoMark } from "./Logo";
import { SignedInAs } from "./SignedInAs";

/** Why "Continue with Google" sent you back to the sign-in page (?error=…). */
const GOOGLE_ERRORS: Record<string, string> = {
  google_off: "Google sign-in isn't set up on this site yet.",
  google_cancelled: "Google sign-in was cancelled.",
  google_expired: "That Google sign-in took too long or was opened in another browser. Try again.",
  google_unverified: "Google hasn't verified that account's email address, so it can't be used to sign in.",
  google_other: "That email already belongs to a KeepStat account linked to a different Google account.",
  google_failed: "Google sign-in didn't work. Try again, or sign in with your password.",
};

export function AuthForm({
  mode,
  google,
  error: initialError,
  signedInAs,
}: {
  mode: "login" | "signup";
  google?: boolean;
  error?: string;
  signedInAs?: string;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(initialError ? GOOGLE_ERRORS[initialError] ?? null : null);
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/auth/${mode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    }).catch(() => null);
    if (!res) {
      setError("Couldn't reach the server.");
      setBusy(false);
      return;
    }
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).error || "Something went wrong.");
      setBusy(false);
      return;
    }
    router.push("/app");
    router.refresh();
  }

  return (
    <main className="auth">
      <form className="auth-card" onSubmit={submit}>
        <Link href="/" className="brand">
          <LogoMark className="" />
          <span className="wordmark">Keep<span className="wm-accent">Stat</span></span>
        </Link>
        <h1>{signup ? "Start keeping your history" : "Welcome back"}</h1>
        <p className="lead">
          {signup ? "Your first site is free forever. No card needed." : "Sign in to see everything you've kept."}
        </p>
        {signedInAs && <SignedInAs email={signedInAs} dashboard />}
        {error && <div className="err" role="alert">{error}</div>}
        {google && (
          <>
            {/* a plain link: the server sends the browser on to Google */}
            <a className="btn google-btn" href="/api/auth/google">
              <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
                <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
                <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
                <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
                <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
              </svg>
              Continue with Google
            </a>
            <div className="auth-or"><span>or with email</span></div>
          </>
        )}
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            autoComplete={signup ? "new-password" : "current-password"}
            required
            minLength={signup ? 8 : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {signup && <span className="hint">At least 8 characters.</span>}
        </div>
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? <span className="spin" /> : signup ? "Create account" : "Sign in"}
        </button>
        <p className="auth-alt">
          {signup ? (
            <>Already have an account? <Link href="/login">Sign in</Link></>
          ) : (
            <>New here? <Link href="/signup">Create an account</Link></>
          )}
        </p>
        <p className="auth-legal">
          <Link href="/privacy">Privacy policy</Link>
        </p>
      </form>
    </main>
  );
}
