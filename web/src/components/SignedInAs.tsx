"use client";

import Link from "next/link";
import { useState } from "react";

/** "Signed in as you@x.com · Sign out", so it's always clear which account you're in. */
export function SignedInAs({ email, dashboard = false }: { email: string; dashboard?: boolean }) {
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setBusy(true);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    // a full load, so every page drops what it knew about the old account
    window.location.href = "/login";
  }

  return (
    <p className="signed-in">
      Signed in as <strong>{email}</strong>
      {dashboard && (
        <>
          {" · "}
          <Link href="/app">Go to dashboard</Link>
        </>
      )}
      {" · "}
      <button type="button" className="linklike" onClick={signOut} disabled={busy}>
        {busy ? "Signing out…" : "Sign out"}
      </button>
    </p>
  );
}
