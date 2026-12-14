import Link from "next/link";
import { LogoMark } from "@/components/Logo";

export const metadata = { title: "Privacy policy · KeepStat" };

const UPDATED = "December 13, 2026";

export default function PrivacyPage() {
  // Set KEEPSTAT_CONTACT_EMAIL in the environment to show where privacy requests go.
  const contact = process.env.KEEPSTAT_CONTACT_EMAIL?.trim();
  const reach = contact ? (
    <>
      email <a href={`mailto:${contact}`}>{contact}</a>
    </>
  ) : (
    <>contact us</>
  );

  return (
    <main className="legal">
      <article className="legal-card">
        <Link href="/" className="brand">
          <LogoMark className="" />
          <span className="wordmark">Keep<span className="wm-accent">Stat</span></span>
        </Link>
        <h1>Privacy policy</h1>
        <p className="lead">Last updated {UPDATED}</p>

        <p>
          KeepStat keeps a permanent copy of your website&apos;s analytics. This page explains what we collect, why,
          and what you can do about it. The short version: we keep only what the service needs, we don&apos;t sell
          anything, and we don&apos;t use advertising trackers.
        </p>

        <h2>Your account</h2>
        <ul>
          <li><strong>Email address</strong>, to identify your account and sign you in.</li>
          <li>
            <strong>Password</strong>, stored only as a one-way scrypt hash. We can&apos;t read it. If you sign in
            with Google, you don&apos;t have a KeepStat password at all.
          </li>
          <li>
            <strong>Google sign-in.</strong> If you use &ldquo;Continue with Google&rdquo;, we ask Google only for
            your email address and Google&apos;s account ID for you. We don&apos;t receive your name, contacts,
            files or anything else from your Google account, and we don&apos;t post or act on your behalf.
          </li>
          <li>
            <strong>A sign-in cookie</strong> that keeps you signed in for up to 30 days. It&apos;s the only cookie
            KeepStat sets, apart from a short-lived one used during Google sign-in.
          </li>
        </ul>

        <h2>Your sites and their data</h2>
        <ul>
          <li>The sites you add, their settings, and the analytics numbers we save for them.</li>
          <li>
            <strong>Analytics provider credentials</strong> (such as API tokens for Vercel, Plausible, Google
            Analytics, Cloudflare, Umami or GitHub). They&apos;re encrypted before they&apos;re stored and used
            only to read your stats.
          </li>
          <li>Files you import, such as spreadsheets of past numbers.</li>
          <li>
            If you create a share link, anyone with that link can see that site&apos;s dashboard until you turn it
            off.
          </li>
        </ul>

        <h2>Visitors to sites that use the KeepStat script</h2>
        <p>If a site owner adds KeepStat&apos;s tracking script, it counts that site&apos;s visitors without cookies:</p>
        <ul>
          <li>Nothing is stored on the visitor&apos;s device.</li>
          <li>
            IP addresses are never stored. To count unique visitors, we combine the IP address and browser details
            with a random value that changes every day and is then thrown away, and keep only the resulting
            scrambled code. It can&apos;t be turned back into an IP address or linked across days.
          </li>
          <li>
            We record the page visited, the referring website, country, device type, browser, operating system,
            campaign tags, and labels for clicks on outbound links, downloads and email links. We never store query
            strings or the full addresses of links clicked.
          </li>
          <li>
            These raw records are deleted after a few days. After that only daily totals remain, such as
            &ldquo;120 visitors from Germany on March 3&rdquo;.
          </li>
        </ul>

        <h2>What we don&apos;t do</h2>
        <ul>
          <li>We don&apos;t sell or rent your data, or share it with advertisers.</li>
          <li>We don&apos;t use advertising or third-party tracking on KeepStat.</li>
          <li>We don&apos;t use your data to train AI models.</li>
        </ul>

        <h2>Who else handles data</h2>
        <p>KeepStat relies on a few services to run:</p>
        <ul>
          <li><strong>Vercel</strong> hosts the app.</li>
          <li><strong>Neon</strong> hosts the database, in the United States.</li>
          <li><strong>Google</strong> handles Google sign-in when you choose it, and serves the fonts KeepStat uses.</li>
          <li>The analytics providers you connect, when we fetch your stats from them.</li>
        </ul>
        <p>We may also disclose information if the law requires it.</p>

        <h2>How long we keep it</h2>
        <p>
          Keeping your history is the point of KeepStat, so your sites&apos; numbers are kept until you delete the site
          or your account. Deleting a site removes its data and stored credentials straight away. Raw visitor
          records from the script are deleted after a few days, as described above.
        </p>

        <h2>Your choices</h2>
        <ul>
          <li>You can export a site&apos;s data as CSV, or delete a site, from its settings at any time.</li>
          <li>
            To get a copy of your account data, correct it, or delete your account entirely, {reach}. We&apos;ll do it
            within 30 days.
          </li>
          <li>
            You can remove KeepStat&apos;s access to your Google account at any time from your Google Account&apos;s
            security settings.
          </li>
        </ul>

        <h2>Children</h2>
        <p>KeepStat isn&apos;t meant for children under 13, and we don&apos;t knowingly collect their data.</p>

        <h2>Changes</h2>
        <p>
          If we change this policy, we&apos;ll post the new version here and update the date at the top of this page.
        </p>

        <h2>Questions</h2>
        <p>For any question about privacy, {reach}.</p>

        <p className="legal-back">
          <Link href="/">← Back to KeepStat</Link>
        </p>
      </article>
    </main>
  );
}
