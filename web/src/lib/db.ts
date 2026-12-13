/**
 * Postgres everywhere:
 *  - production (Vercel): DATABASE_URL from the Neon integration
 *  - local dev: PGlite, a real Postgres compiled to WASM, stored in ./data/pg
 * Both speak the same SQL, so there is one schema and one set of queries.
 */
import path from "node:path";
import fs from "node:fs";
import type { Sql, TransactionSql } from "postgres";

export type Row = Record<string, unknown>;
export interface Db {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
  tx<T>(fn: (q: Db) => Promise<T>): Promise<T>;
}

export const DATA_DIR = process.env.KEEPSTAT_DATA_DIR || path.join(process.cwd(), "data");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS sites (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  auto_snapshot BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One row per site per period. granularity 'day' (date = YYYY-MM-DD) or
-- 'month' (date = YYYY-MM-01, for imports that only have monthly totals).
CREATE TABLE IF NOT EXISTS metrics (
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  granularity TEXT NOT NULL CHECK (granularity IN ('day','month')),
  date TEXT NOT NULL,
  visitors INTEGER,
  pageviews INTEGER,
  bounce_rate DOUBLE PRECISION,
  origin TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, granularity, date)
);
CREATE TABLE IF NOT EXISTS sources (
  id SERIAL PRIMARY KEY,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  config_enc TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS snapshots (
  id SERIAL PRIMARY KEY,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  source_id INTEGER REFERENCES sources(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  status TEXT NOT NULL,
  rows INTEGER NOT NULL DEFAULT 0,
  range_from TEXT,
  range_to TEXT,
  visitors INTEGER,
  error TEXT,
  raw TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS snapshots_site ON snapshots(site_id, created_at DESC);
CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- v2: remember how many days back each source is allowed to read (Vercel plan limit)
ALTER TABLE sources ADD COLUMN IF NOT EXISTS max_days INTEGER;
-- v3: what made up the traffic (top pages, referrers, countries, devices), kept forever.
-- Daily rows have date_from = date_to; the first backfill stores one row per key for its whole range.
CREATE TABLE IF NOT EXISTS breakdowns (
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  dimension TEXT NOT NULL,
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  key TEXT NOT NULL,
  visitors INTEGER,
  pageviews INTEGER,
  PRIMARY KEY (site_id, dimension, date_from, date_to, key)
);
CREATE INDEX IF NOT EXISTS breakdowns_range ON breakdowns(site_id, dimension, date_to);
-- v4: push sources (your own script sends numbers). Only a SHA-256 of the key is stored.
ALTER TABLE sources ADD COLUMN IF NOT EXISTS ingest_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS sources_ingest ON sources(ingest_hash) WHERE ingest_hash IS NOT NULL;
-- v5: average visit length in seconds (Plausible, GA4, push API)
ALTER TABLE metrics ADD COLUMN IF NOT EXISTS avg_duration DOUBLE PRECISION;
-- the Explore view reads one item's history across all dates
CREATE INDEX IF NOT EXISTS breakdowns_key ON breakdowns(site_id, dimension, key);
-- v6: public share links (read-only dashboard at /share/<token>); null = not shared
ALTER TABLE sites ADD COLUMN IF NOT EXISTS share_token TEXT;
ALTER TABLE sites ADD COLUMN IF NOT EXISTS share_breakdowns BOOLEAN NOT NULL DEFAULT TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS sites_share ON sites(share_token) WHERE share_token IS NOT NULL;
-- v7: KeepStat's own tracking script. A visit = one person's pageviews with < 30 min between them,
-- within one day. visitor is a hash with a salt that changes daily; no IPs or cookies are kept.
-- Raw visits are only kept a few days: they're rolled up into metrics + breakdowns.
ALTER TABLE sources ADD COLUMN IF NOT EXISTS public_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS sources_public ON sources(public_key) WHERE public_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS visits (
  id BIGSERIAL PRIMARY KEY,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  visitor TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  pageviews INTEGER NOT NULL DEFAULT 1,
  entry TEXT, referrer TEXT, country TEXT, device TEXT, browser TEXT, os TEXT, utm_source TEXT, utm_campaign TEXT
);
CREATE INDEX IF NOT EXISTS visits_lookup ON visits(site_id, visitor, last_at DESC);
CREATE INDEX IF NOT EXISTS visits_day ON visits(site_id, day);
CREATE TABLE IF NOT EXISTS page_hits (
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (site_id, day, path)
);
-- v8: clicks from the tracking script (links out, downloads, data-keepstat labels). Raw rows are kept a few
-- days like visits, then only the daily "click" breakdown remains. target is a label, never a full URL.
CREATE TABLE IF NOT EXISTS clicks (
  id BIGSERIAL PRIMARY KEY,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  visitor TEXT NOT NULL,
  target TEXT NOT NULL,
  path TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS clicks_day ON clicks(site_id, day);
-- v9: "Continue with Google". google_sub is Google's id for the account (the OpenID "sub" claim).
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub) WHERE google_sub IS NOT NULL;
`;

/** Bump when SCHEMA changes; cold starts skip the DDL when the database is already current. */
const SCHEMA_VERSION = "9";

async function connectPostgres(url: string): Promise<Db> {
  const { default: postgres } = await import("postgres");
  // prepare:false so it works through Neon's pooled (PgBouncer) connection string.
  const sql = postgres(url, {
    prepare: false,
    max: Number(process.env.KEEPSTAT_DB_POOL || 8),
    idle_timeout: 20,
    connect_timeout: 15,
  });
  const wrap = (s: Sql | TransactionSql): Db => ({
    query: async <T,>(text: string, params: unknown[] = []) =>
      (await s.unsafe(text, params as never[])) as unknown as T[],
    tx: async <T,>(fn: (q: Db) => Promise<T>) =>
      (await sql.begin((t) => fn(wrap(t)))) as T,
  });
  const current = await sql
    .unsafe("SELECT value FROM app_config WHERE key = 'schema_version'")
    .catch(() => [] as { value?: string }[]);
  if (current[0]?.value !== SCHEMA_VERSION) {
    // .simple() runs the multi-statement schema in one round trip (the extended protocol allows one statement).
    await sql.unsafe(SCHEMA).simple();
    await sql.unsafe(
      "INSERT INTO app_config (key, value) VALUES ('schema_version', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [SCHEMA_VERSION]
    );
  }
  return wrap(sql);
}

async function connectPglite(): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = path.join(DATA_DIR, "pg");
  fs.mkdirSync(dir, { recursive: true });
  const pg = new PGlite(dir);
  await pg.exec(SCHEMA);
  type Q = { query: (t: string, p?: unknown[]) => Promise<{ rows: unknown[] }> };
  const wrap = (c: Q): Db => ({
    query: async <T,>(text: string, params: unknown[] = []) => (await c.query(text, params)).rows as T[],
    tx: async <T,>(fn: (q: Db) => Promise<T>) => pg.transaction((t) => fn(wrap(t as unknown as Q))) as Promise<T>,
  });
  return wrap(pg as unknown as Q);
}

declare global {
  // eslint-disable-next-line no-var
  var __keepstatDb: Promise<Db> | undefined;
}

/**
 * The Postgres connection string. Vercel's Neon integration names it DATABASE_URL / POSTGRES_URL,
 * or e.g. STORAGE_DATABASE_URL when a custom prefix is set, so accept any of those (pooled ones only).
 */
export function databaseUrl(): string | undefined {
  const env = process.env;
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (env.POSTGRES_URL) return env.POSTGRES_URL;
  const key = Object.keys(env)
    .filter((k) => /(^|_)(DATABASE_URL|POSTGRES_URL)$/.test(k))
    .sort()[0];
  return key ? env[key] : undefined;
}

export function db(): Promise<Db> {
  if (!globalThis.__keepstatDb) {
    const url = databaseUrl();
    if (!url && process.env.VERCEL)
      throw new Error("DATABASE_URL is not set. Add a Neon database to this Vercel project (Storage tab).");
    globalThis.__keepstatDb = (url ? connectPostgres(url) : connectPglite()).catch((e) => {
      globalThis.__keepstatDb = undefined; // retry on next request
      throw e;
    });
  }
  return globalThis.__keepstatDb;
}

/** Shorthand: run one query on the shared connection. */
export async function q<T = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await db()).query<T>(text, params);
}
export async function q1<T = Row>(text: string, params: unknown[] = []): Promise<T | undefined> {
  return (await q<T>(text, params))[0];
}
