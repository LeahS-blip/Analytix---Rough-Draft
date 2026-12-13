// Set a new password for a KeepStat account (there's no "forgot password" email yet).
// Asks for the email and the new password (typed hidden), saves it the same way signup does,
// and signs that account out everywhere.
//
// Live site:  $env:DATABASE_URL = "<the Neon connection string from Vercel>"; node web/scripts/reset-password.mjs
// Local copy: node web/scripts/reset-password.mjs   (uses web/data/pg; stop `npm run dev` first)
import crypto from "node:crypto";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// one reader for the whole run; typed passwords are not echoed
let muted = false;
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
const write = rl._writeToOutput?.bind(rl);
rl._writeToOutput = (s) => { if (!muted) write?.(s); }; // prompts go straight to stdout; this only echoes typing
const lines = rl[Symbol.asyncIterator]();
async function ask(prompt, hidden = false) {
  muted = hidden;
  process.stdout.write(prompt);
  const { value, done } = await lines.next();
  muted = false;
  if (hidden && process.stdin.isTTY) process.stdout.write("\n");
  if (done) throw new Error("Input ended before all answers were given.");
  return value;
}

// same format as hashPassword() in src/lib/auth.ts
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
}

async function connect() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (url) {
    const { default: postgres } = await import("postgres");
    const sql = postgres(url, { prepare: false, max: 1, connect_timeout: 15 });
    return { where: "the live database", query: (t, p) => sql.unsafe(t, p), close: () => sql.end() };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = new PGlite(process.env.KEEPSTAT_DATA_DIR ? path.join(process.env.KEEPSTAT_DATA_DIR, "pg") : path.join(WEB, "data", "pg"));
  return { where: "the local database (web/data/pg)", query: async (t, p) => (await pg.query(t, p)).rows, close: () => pg.close() };
}

let db;
try {
  db = await connect();
  console.log(`Resetting a password in ${db.where}.`);
  const email = (await ask("Email: ")).trim().toLowerCase();
  const [user] = await db.query("SELECT id FROM users WHERE email = $1", [email]);
  if (!user) throw new Error(`No account with the email ${email} here. Check the spelling${db.where.startsWith("the local") ? ", or set DATABASE_URL for the live site" : ""}.`);
  const pw = await ask("New password (at least 8 characters, hidden): ", true);
  if (pw.length < 8) throw new Error("The password must be at least 8 characters. Nothing was changed.");
  if ((await ask("Type it again: ", true)) !== pw) throw new Error("The two passwords didn't match. Nothing was changed.");
  await db.query("UPDATE users SET password_hash = $1 WHERE id = $2", [hashPassword(pw), user.id]);
  await db.query("DELETE FROM sessions WHERE user_id = $1", [user.id]);
  console.log(`Done. Sign in as ${email} with your new password.`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  rl.close();
  await db?.close();
}
