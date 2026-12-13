"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ParseResult } from "@/lib/parseImport";
import type { DashProps } from "./Dashboard";
import { applyTheme, Modal, useUi } from "./Dashboard";
import { CoverageGrid } from "./charts";
import { ago, api, dayLabel, fmt, monthLabel, postJson, stamp } from "./client";
import { TIMEZONES } from "./NewSiteForm";
import { PROVIDER_UI, providerColor, providerUi } from "./providers";

/* ---------------- snapshots ---------------- */

export function SnapshotsView({ site, daily, snapshots, sources }: DashProps) {
  const { toast, refresh, openAddSource } = useUi();
  const [busy, setBusy] = useState(false);
  const coverage = useMemo(() => new Map(daily.map((d) => [d.date, d.visitors])), [daily]);
  const live = sources.filter((s) => s.active && s.kind !== "push");

  async function captureNow() {
    if (!live.length) return openAddSource();
    setBusy(true);
    let ok = 0;
    const errs: string[] = [];
    for (const s of live) {
      const r = await postJson<{ rows: number }>(`/api/sources/${s.id}/run`);
      if ("error" in r) errs.push(`${s.label}: ${r.error}`);
      else ok++;
    }
    setBusy(false);
    toast(errs.length ? `Snapshot failed: ${errs[0]}` : `Snapshot captured from ${ok} source${ok === 1 ? "" : "s"}`, errs.length ? "error" : "ok");
    refresh();
  }

  return (
    <>
      <p className="view-intro">
        KeepStat saves a dated snapshot of your numbers every day, so your history stays even after your provider stops showing it.
        Every import is logged here too, with the original file kept as the receipt.
      </p>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Daily coverage</h3>
            <div className="sub">Last 26 weeks · {site.name}</div>
          </div>
          <span className="mono" style={{ fontSize: 12, color: "var(--accent)" }}>{fmt(daily.length)} days kept</span>
        </div>
        <div className="cov">
          <CoverageGrid weeks={26} byDate={coverage} />
          <div className="cov-foot">
            <span>
              {live.length
                ? site.auto_snapshot
                  ? `Auto-snapshot on · checked hourly, captured once a day`
                  : "Auto-snapshot is off in Settings"
                : "No live source — connect one for automatic daily snapshots"}
            </span>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Snapshot &amp; import log</h3>
            <div className="sub">Most recent first</div>
          </div>
          <button className="btn sm" onClick={captureNow} disabled={busy}>
            {busy ? <span className="spin" /> : null} {live.length ? "Capture now" : "Connect a source"}
          </button>
        </div>
        {snapshots.length ? (
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr><th>When</th><th>Source</th><th>Range</th><th className="num">Rows</th><th className="num">Visitors</th><th>Status</th></tr>
              </thead>
              <tbody>
                {snapshots.map((s) => (
                  <tr key={s.id}>
                    <td className="mono" style={{ fontSize: 12 }}>{stamp(s.created_at)}</td>
                    <td className="wrap">{providerUi(s.kind) ? s.label : `${s.kind.toUpperCase()} · ${s.label}`}</td>
                    <td className="mono small">{s.range_from ? `${s.range_from} → ${s.range_to}` : "—"}</td>
                    <td className="num">{fmt(s.rows)}</td>
                    <td className="num">{fmt(s.visitors)}</td>
                    <td>
                      {s.status === "ok" ? <span className="st ok">✓ stored</span> : <span className="st bad" title={s.error ?? ""}>✕ {s.error?.slice(0, 60) ?? "failed"}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted small">No snapshots yet.</p>
        )}
      </div>
    </>
  );
}

/* ---------------- import ---------------- */

export function ImportView({ site }: DashProps) {
  const { toast, refresh, openAddSource } = useUi();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<ParseResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const shotInput = useRef<HTMLInputElement>(null);
  const [shotDrag, setShotDrag] = useState(false);
  const [reading, setReading] = useState(false);
  const [aiNote, setAiNote] = useState<{ notes: string; method: string } | null>(null);

  async function previewText(name: string, text: string) {
    setFile({ name, text });
    const r = await postJson<ParseResult>(`/api/sites/${site.id}/import`, { text, filename: name });
    if ("error" in r) setError(r.error);
    else setPreview(r);
  }

  async function load(f: File) {
    if (f.type.startsWith("image/")) return loadShot(f);
    setError(null);
    setPreview(null);
    setAiNote(null);
    if (f.size > 5 * 1024 * 1024) return setError("That file is larger than 5 MB.");
    setBusy(true);
    await previewText(f.name, await f.text());
    setBusy(false);
  }

  // Can this server read screenshots with AI? If not, the browser reads them itself (text recognition).
  const [aiReady, setAiReady] = useState<boolean | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  useEffect(() => {
    api<{ ai: boolean }>(`/api/sites/${site.id}/import/screenshot`, "GET").then((r) => setAiReady("error" in r ? false : r.ai));
  }, [site.id]);

  async function readWithOcr(f: File, why?: string) {
    setProgress("Reading text… 0%");
    const [{ ocrImage }, { layoutToRows, textToRows, rowsToCsv }] = await Promise.all([import("./ocr"), import("@/lib/ocrRows")]);
    const { text, lines } = await ocrImage(f, (p) => setProgress(`Reading text… ${Math.round(p * 100)}%`));
    if (process.env.NODE_ENV !== "production") (window as unknown as { __ocr: unknown }).__ocr = { text, lines };
    // line numbers up with their column headings when it can; plain text rules otherwise
    const byLayout = layoutToRows(lines);
    const byText = textToRows(text);
    const found = byLayout.rows.length >= byText.rows.length ? byLayout : byText;
    if (!found.rows.length)
      return setError(
        found.linesWithDates
          ? "Found dates but no numbers next to them. Try a screenshot of just the table, with its column headings."
          : "Couldn't find dated numbers in that screenshot. Without AI, KeepStat reads tables and lists of numbers, not chart lines: use the dashboard's table view, or export a CSV."
      );
    const cols = found.columns.map((c) => (c === "pageviews" ? "page views" : c === "bounce_rate" ? "bounce rate" : c)).join(", ");
    setAiNote({
      method: "ocr",
      notes:
        `${why ? why + " " : ""}Read ${found.rows.length} row${found.rows.length === 1 ? "" : "s"} with text recognition (no AI). ` +
        (found.headerFound ? `Columns: ${cols}.` : "No column headings were found, so the first number is taken as visitors and the second as page views."),
    });
    await previewText("Screenshot (text recognition).csv", rowsToCsv(found.rows));
  }

  async function loadShot(f: File) {
    setError(null);
    setPreview(null);
    setAiNote(null);
    setFile(null);
    if (!f.type.startsWith("image/")) return setError("Drop an image (PNG, JPEG or WebP) here, or use the CSV box for files.");
    setReading(true);
    try {
      if (!aiReady) return await readWithOcr(f);
      setProgress("Reading the numbers…");
      const img = await shrinkImage(f);
      const r = await postJson<{ csv: string; filename: string; notes: string; method: string }>(`/api/sites/${site.id}/import/screenshot`, img);
      if ("error" in r) {
        // AI unavailable or failed: fall back to reading the text in the browser
        if (/doesn't look like|No dated numbers|declined/.test(r.error)) return setError(r.error);
        return await readWithOcr(f, "AI reading wasn't available, so");
      }
      setAiNote({ notes: r.notes, method: r.method });
      await previewText(r.filename, r.csv);
    } catch {
      setError("Couldn't read that image. Try a PNG or JPEG screenshot.");
    } finally {
      setReading(false);
      setProgress(null);
    }
  }

  // Paste a screenshot straight from the clipboard (Ctrl/Cmd+V) anywhere on this page.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
      const f = item?.getAsFile();
      if (f) {
        e.preventDefault();
        loadShot(f);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  async function save() {
    if (!file) return;
    setBusy(true);
    const r = await postJson<{ saved: number }>(`/api/sites/${site.id}/import`, { text: file.text, filename: file.name, confirm: true });
    setBusy(false);
    if ("error" in r) return setError(r.error);
    toast(`Imported ${fmt(r.saved)} rows into your history`);
    setPreview(null);
    setFile(null);
    refresh();
    router.push(`/app/${site.id}/overview`);
  }

  const days = preview?.rows.filter((r) => r.granularity === "day").length ?? 0;
  const months = preview?.rows.filter((r) => r.granularity === "month").length ?? 0;

  return (
    <>
      <p className="view-intro">Connect a source once and it fetches daily; or bring a file for a one-time backfill of your older history.</p>
      <div className="imp-grid">
        <div className="imp">
          <div className="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 12h6M12 9v6" /><rect x="3" y="4" width="18" height="16" rx="3" /></svg></div>
          <h3>Connect a source</h3>
          <p>Vercel, Plausible, Umami, Cloudflare, Google Analytics, GitHub, or your own script. KeepStat backfills what it can, then saves a snapshot every day.</p>
          <button className="btn primary" onClick={openAddSource}>Add a source</button>
        </div>
        <div className="imp">
          <div className="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15V3M8 7l4-4 4 4" /><path d="M4 15v4a2 2 0 002 2h12a2 2 0 002-2v-4" /></svg></div>
          <h3>Upload CSV / JSON</h3>
          <p>Daily or monthly rows. KeepStat finds the date, visitors, page-view and bounce columns for you.</p>
          <div
            className={`dropzone${drag ? " drag" : ""}${busy ? " busy" : ""}`}
            role="button"
            tabIndex={0}
            onClick={() => input.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files?.[0];
              if (f) load(f);
            }}
          >
            {busy ? "Reading…" : file ? `✓ ${file.name}` : "Click or drop a .csv / .json file"}
          </div>
          <input
            ref={input}
            type="file"
            accept=".csv,.json,.tsv,.txt,text/csv,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) load(f);
              e.target.value = "";
            }}
          />
        </div>
        <div className="imp">
          <div className="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="8.5" cy="10" r="1.6" /><path d="M21 16l-5-5-4 4-2-2-4 4" /></svg></div>
          <h3>Screenshot import</h3>
          <p>
            {aiReady === false
              ? "Drop or paste a screenshot of a stats table. KeepStat reads the dates and numbers in your browser, and you check them before saving."
              : "Drop or paste a screenshot of any dashboard. AI reads the numbers into rows, and you check them before saving."}
          </p>
          <div
            className={`dropzone${shotDrag ? " drag" : ""}${reading ? " busy" : ""}`}
            role="button"
            tabIndex={0}
            onClick={() => shotInput.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && shotInput.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setShotDrag(true); }}
            onDragLeave={() => setShotDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setShotDrag(false);
              const f = e.dataTransfer.files?.[0];
              if (f) loadShot(f);
            }}
          >
            {reading ? <><span className="spin" /> {progress ?? "Reading…"}</> : "Click, drop, or paste (Ctrl+V) an image"}
          </div>
          <input
            ref={shotInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadShot(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      {error && <div className="err" role="alert">{error}</div>}
      {aiNote && preview && (
        <div className={`ai-note${aiNote.method !== "exact" ? " est" : ""}`} role="status">
          <b>{aiNote.method === "estimated" ? "Estimated from the chart." : aiNote.method === "ocr" ? "Read from the screenshot's text." : "Read from the screenshot."}</b> {aiNote.notes}{" "}
          {aiNote.method === "exact" ? "Check a few rows against the original before saving." : "Check the numbers against the original before saving."}
        </div>
      )}

      {preview && file && (
        <div className="card">
          <div className="card-head">
            <div>
              <h3>Mapped from {file.name}</h3>
              <div className="sub">
                {fmt(preview.rows.length)} rows · {preview.rows[0].date} → {preview.rows.at(-1)!.date} · check the numbers, then save
              </div>
            </div>
          </div>
          <div className="preview-meta">
            <span className="pchip">date ← <b>{preview.columns.date}</b></span>
            {preview.columns.visitors && <span className="pchip">visitors ← <b>{preview.columns.visitors}</b></span>}
            {preview.columns.pageviews && <span className="pchip">page views ← <b>{preview.columns.pageviews}</b></span>}
            {preview.columns.bounce_rate && <span className="pchip">bounce ← <b>{preview.columns.bounce_rate}</b></span>}
            {days > 0 && <span className="pchip">{fmt(days)} daily rows</span>}
            {months > 0 && <span className="pchip">{fmt(months)} monthly rows</span>}
            {preview.merged > 0 && <span className="pchip">{preview.merged} duplicate dates summed</span>}
          </div>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr><th>Date</th><th className="num">Visitors</th><th className="num">Page views</th><th className="num">Bounce</th></tr>
              </thead>
              <tbody>
                {previewRows(preview).map((r, i) =>
                  r ? (
                    <tr key={r.date + r.granularity}>
                      <td className="mono" style={{ fontSize: 12 }}>{r.granularity === "month" ? monthLabel(r.date.slice(0, 7)) : `${dayLabel(r.date)}, ${r.date.slice(0, 4)}`}</td>
                      <td className="num">{fmt(r.visitors)}</td>
                      <td className="num">{fmt(r.pageviews)}</td>
                      <td className="num">{r.bounce_rate == null ? "—" : r.bounce_rate + "%"}</td>
                    </tr>
                  ) : (
                    <tr key={"gap" + i}><td className="faint">…</td><td className="num faint">…</td><td className="num faint">…</td><td className="num faint">…</td></tr>
                  )
                )}
              </tbody>
            </table>
          </div>
          {preview.skipped.length > 0 && (
            <div className="skipped">
              Skipped {preview.skipped.length} row{preview.skipped.length === 1 ? "" : "s"}:{" "}
              {preview.skipped.slice(0, 3).map((s) => `line ${s.line} (${s.reason})`).join("; ")}
              {preview.skipped.length > 3 ? "…" : ""}
            </div>
          )}
          <p className="muted small" style={{ marginTop: 12 }}>
            Rows for dates you already have are updated with these numbers. The original file is kept in your snapshot log.
          </p>
          <div className="modal-actions" style={{ marginTop: 14 }}>
            <button className="btn ghost" onClick={() => { setPreview(null); setFile(null); setAiNote(null); }}>Discard</button>
            <button className="btn primary" onClick={save} disabled={busy}>{busy ? <span className="spin" /> : null} Confirm &amp; save</button>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Shrink a screenshot before upload: the long edge to at most 2000px, re-encoded as JPEG unless
 * it's already small. Keeps requests well under the server's body limit and reads just as well.
 */
async function shrinkImage(f: File): Promise<{ image: string; mediaType: string }> {
  const MAX = 2000;
  const bitmap = await createImageBitmap(f);
  const scale = Math.min(1, MAX / Math.max(bitmap.width, bitmap.height));
  const small = scale === 1 && f.size < 1.5 * 1024 * 1024 && ["image/png", "image/jpeg", "image/webp"].includes(f.type);
  if (small) {
    const buf = new Uint8Array(await f.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { image: btoa(bin), mediaType: f.type };
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // transparent PNGs become white, not black, as JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/jpeg", 0.9);
  return { image: url.slice(url.indexOf(",") + 1), mediaType: "image/jpeg" };
}

function previewRows(p: ParseResult) {
  const r = p.rows;
  if (r.length <= 8) return r;
  return [...r.slice(0, 4), null, ...r.slice(-4)];
}

/* ---------------- sources ---------------- */

export function SourcesView({ sources }: DashProps) {
  const { toast, refresh, openAddSource, openModal, closeModal } = useUi();
  const [busyId, setBusyId] = useState<number | null>(null);

  async function run(id: number) {
    setBusyId(id);
    const r = await postJson<{ rows: number }>(`/api/sources/${id}/run`);
    setBusyId(null);
    toast("error" in r ? `Snapshot failed: ${r.error}` : `Snapshot stored · ${r.rows} days updated`, "error" in r ? "error" : "ok");
    refresh();
  }
  async function toggle(id: number, active: boolean) {
    const r = await api(`/api/sources/${id}`, "PATCH", { active });
    toast("error" in r ? r.error : active ? "Daily snapshots resumed" : "Daily snapshots paused", "error" in r ? "error" : "ok");
    refresh();
  }
  function remove(id: number, label: string) {
    openModal(
      <Modal title={`Disconnect ${label}?`} desc="KeepStat stops fetching from it. Everything it already saved stays in your history.">
        <div className="modal-actions">
          <button className="btn" onClick={closeModal}>Cancel</button>
          <button
            className="btn danger"
            onClick={async () => {
              const r = await api(`/api/sources/${id}`, "DELETE");
              closeModal();
              toast("error" in r ? r.error : "Source disconnected", "error" in r ? "error" : "ok");
              refresh();
            }}
          >
            Disconnect
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <>
      <p className="view-intro">The sources feeding this site&apos;s history. Each one keeps its own daily snapshot.</p>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Connected sources</h3>
            <div className="sub">{sources.length} connected</div>
          </div>
          <button className="btn primary sm" onClick={openAddSource}>+ Add source</button>
        </div>
        {sources.length ? (
          <div className="conn-list">
            {sources.map((s) => {
              const failing = !!s.last_error;
              return (
                <div className="conn" key={s.id}>
                  <span className="cd" style={{ background: providerColor(s.kind) }} />
                  <div className="info">
                    <div className="n">{s.label}</div>
                    <div className="s">
                      {s.kind === "push"
                        ? s.last_success_at ? `last push ${ago(s.last_success_at)}` : "waiting for the first push"
                        : s.kind === "script"
                          ? sources.some((o) => o.active && o.kind !== "script" && o.kind !== "push")
                            ? "adds bounce rate and visit length"
                            : "measures your site's visits"
                          : `last fetched ${ago(s.last_success_at)}`}{" "}
                      · added {stamp(s.created_at)}
                    </div>
                    {failing && <div className="e">{s.last_error}</div>}
                  </div>
                  <span className={`status ${!s.active ? "off" : failing ? "err" : "on"}`}>{!s.active ? "paused" : failing ? "● error" : "● live"}</span>
                  <div className="actions">
                    {s.kind === "script" && s.public_key && (
                      <button className="btn sm ghost" onClick={() => openModal(<ScriptModal keyValue={s.public_key!} />)}>Snippet</button>
                    )}
                    {s.kind !== "push" && (
                      <button className="btn sm ghost" onClick={() => run(s.id)} disabled={busyId === s.id}>
                        {busyId === s.id ? <span className="spin" /> : s.kind === "script" ? "Update now" : "Fetch now"}
                      </button>
                    )}
                    <button className="btn sm ghost" onClick={() => toggle(s.id, !s.active)}>{s.active ? "Pause" : "Resume"}</button>
                    <button className="btn sm ghost danger" onClick={() => remove(s.id, s.label)}>Disconnect</button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="src-empty">
            <div className="src-empty-ic">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 007.5.5l3-3a5 5 0 00-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 00-7.5-.5l-3 3a5 5 0 007 7l1.7-1.7" /></svg>
            </div>
            <div>
              <h4>No live source yet</h4>
              <p>Connect where your stats live. KeepStat backfills whatever the provider still shows, then saves a snapshot every day, so nothing drops out of view.</p>
              <div className="src-chips">
                <button className="btn primary sm" onClick={openAddSource}>Add a source</button>
                {PROVIDER_UI.map((p) => (
                  <span key={p.kind} className="pchip faint">{p.name}</span>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

type Choice = { id: string; label: string; sub?: string };

export function AddSourceModal({ siteId, initial }: { siteId: number; initial?: string }) {
  const { toast, refresh, closeModal, openModal } = useUi();
  const router = useRouter();
  const [kind, setKind] = useState<string | null>(initial ?? null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ui = kind ? providerUi(kind) : null;

  function reset(k: string | null) {
    setKind(k);
    setFields({});
    setChoices(null);
    setChosen(null);
    setError(null);
  }

  const filled = !!ui && ui.fields.every((f) => f.optional || (fields[f.name] ?? "").trim());

  async function find(e: React.FormEvent) {
    e.preventDefault();
    if (!ui) return;
    if (!ui.pick) return connect();
    setBusy(true);
    setError(null);
    const r = await postJson<{ choices: Choice[] }>(`/api/connect/${ui.kind}/options`, { fields });
    setBusy(false);
    if ("error" in r) return setError(r.error);
    setChoices(r.choices);
    if (r.choices.length === 1) setChosen(r.choices[0].id);
  }

  async function connect() {
    if (!ui) return;
    setBusy(true);
    setError(null);
    const r = await postJson<{ id: number; key?: string; first: { ok: boolean; rows: number; error?: string } }>(`/api/sites/${siteId}/sources`, {
      kind: ui.kind,
      fields,
      choice: chosen,
    });
    setBusy(false);
    if ("error" in r) return setError(r.error);
    refresh();
    router.push(`/app/${siteId}/sources`);
    if (r.key) return openModal(ui.kind === "script" ? <ScriptModal keyValue={r.key} /> : <PushKeyModal keyValue={r.key} />);
    closeModal();
    toast(
      r.first.ok ? `${ui.name} connected · ${r.first.rows} day${r.first.rows === 1 ? "" : "s"} saved` : `Connected, but the first fetch failed: ${r.first.error}`,
      r.first.ok ? "ok" : "error"
    );
  }

  if (!ui)
    return (
      <Modal title="Add a source" desc="Pick where your numbers live. KeepStat backfills what it can, then saves a snapshot every day.">
        <div className="source-grid">
          {PROVIDER_UI.map((o) => (
            <button className="source-opt" key={o.kind} onClick={() => reset(o.kind)}>
              <span className="cd" style={{ background: o.color }} />
              <span><span className="n">{o.name}</span><br /><span className="s">{o.sub}</span></span>
            </button>
          ))}
        </div>
        <p className="muted small" style={{ marginTop: 14 }}>Have an export instead? Use Import for a one-time CSV or JSON backfill.</p>
      </Modal>
    );

  return (
    <Modal title={`Connect ${ui.name}`} desc={ui.keeps}>
      <ol className="steps-mini">
        {ui.steps.map((s) => (
          <li key={s.text}>
            {s.text}
            {s.href && <> <a href={s.href} target="_blank" rel="noreferrer">{s.link}</a></>}
          </li>
        ))}
        {ui.kind !== "push" && ui.kind !== "script" && <li>Credentials are encrypted before they&apos;re stored, and only used to read your stats.</li>}
      </ol>
      {error && <div className="err" role="alert">{error}</div>}
      <form onSubmit={find}>
        {ui.fields.map((f, i) => (
          <div className="field" key={f.name}>
            <label htmlFor={`f-${f.name}`}>
              {f.label}
              {f.optional && <span className="faint"> · optional</span>}
            </label>
            {f.type === "textarea" ? (
              <textarea
                id={`f-${f.name}`}
                className="input mono"
                rows={5}
                spellCheck={false}
                placeholder={f.placeholder}
                value={fields[f.name] ?? ""}
                onChange={(e) => { setFields({ ...fields, [f.name]: e.target.value }); setChoices(null); setChosen(null); }}
                autoFocus={i === 0}
              />
            ) : (
              <input
                id={`f-${f.name}`}
                className="input"
                type={f.type === "password" ? "password" : f.type === "url" ? "url" : "text"}
                autoComplete="off"
                placeholder={f.placeholder}
                value={fields[f.name] ?? ""}
                onChange={(e) => { setFields({ ...fields, [f.name]: e.target.value }); setChoices(null); setChosen(null); }}
                autoFocus={i === 0}
              />
            )}
            {f.help && <div className="faint small" style={{ marginTop: 4 }}>{f.help}</div>}
          </div>
        ))}
        {ui.pick && !choices && (
          <button className="btn" type="submit" disabled={busy || !filled}>
            {busy ? <span className="spin" /> : `Find ${ui.pick.toLowerCase().replace(/y$/, "ie")}s`}
          </button>
        )}
      </form>
      {choices && (
        <div className="field">
          <label>{ui.pick}</label>
          <div className="proj-list">
            {choices.map((c) => (
              <button key={c.id} type="button" className="proj" aria-pressed={chosen === c.id} onClick={() => setChosen(c.id)}>
                <span className="pn">{c.label}</span>
                {c.sub && <span className="pt">{c.sub}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={() => reset(null)}>Back</button>
        <button className="btn primary" onClick={connect} disabled={busy || !filled || (!!ui.pick && !chosen)}>
          {busy && (choices || !ui.pick) ? (
            <><span className="spin" /> {ui.kind === "push" || ui.kind === "script" ? "Creating…" : "Backfilling…"}</>
          ) : ui.kind === "push" ? "Create key" : ui.kind === "script" ? "Get the snippet" : "Connect & backfill"}
        </button>
      </div>
    </Modal>
  );
}

export function ScriptModal({ keyValue }: { keyValue: string }) {
  const { closeModal, toast } = useUi();
  const origin = typeof window === "undefined" ? "https://keepstat.vercel.app" : window.location.origin;
  const tag = `<script defer src="${origin}/k.js" data-site="${keyValue}"></script>`;
  return (
    <Modal title="Add the script to your site" desc="Paste this into the <head> of every page (in Next.js: app/layout.tsx; in most site builders: custom code → head).">
      <pre className="code-block">{tag}</pre>
      <ul className="steps-mini" style={{ marginTop: 12 }}>
        <li>Visits start showing up on your dashboard as soon as the script is live; numbers for today update each time you open it.</li>
        <li>Bounce rate = visits that saw only one page. A visit ends after 30 minutes without a page view.</li>
        <li>It skips bots and localhost. No cookies or local storage; IPs are only used to make an anonymous hash that changes every day.</li>
        <li>
          Clicks are counted too: links to other sites, downloads, and email and phone links. To track a button, add{" "}
          <code>{'data-keepstat="Signup button"'}</code> to it. Only that label or the link&apos;s site and file name is kept, never the full address.
        </li>
        <li>In Next.js you can also use <code>{"<Script strategy=\"afterInteractive\" … />"}</code> from <code>next/script</code>.</li>
      </ul>
      <div className="modal-actions">
        <button className="btn" onClick={() => navigator.clipboard?.writeText(tag).then(() => toast("Snippet copied"))}>Copy snippet</button>
        <button className="btn primary" onClick={closeModal}>Done</button>
      </div>
    </Modal>
  );
}

function PushKeyModal({ keyValue }: { keyValue: string }) {
  const { closeModal, toast } = useUi();
  const origin = typeof window === "undefined" ? "https://keepstat.vercel.app" : window.location.origin;
  const curl = `curl -X POST ${origin}/api/ingest \\
  -H "Authorization: Bearer ${keyValue}" \\
  -H "Content-Type: application/json" \\
  -d '{"date":"${new Date().toISOString().slice(0, 10)}","visitors":120,"pageviews":310,
       "pages":[{"key":"/","visitors":80,"pageviews":150}],
       "referrers":[{"key":"google.com","visitors":30}]}'`;
  return (
    <Modal title="Your push key" desc="Copy it now. KeepStat stores only a fingerprint of it, so it can't be shown again.">
      <div className="field">
        <label>Key</label>
        <div style={{ display: "flex", gap: 8 }}>
          <input className="input mono" readOnly value={keyValue} onFocus={(e) => e.target.select()} />
          <button className="btn" onClick={() => navigator.clipboard?.writeText(keyValue).then(() => toast("Key copied"))}>Copy</button>
        </div>
      </div>
      <div className="field">
        <label>Send a day (from any script or cron job)</label>
        <pre className="code-block">{curl}</pre>
        <div className="faint small" style={{ marginTop: 6 }}>
          Send <code>{"{ rows: [...] }"}</code> for many days at once (up to 5,000). Sending a date again replaces it. <code>pages</code>,{" "}
          <code>referrers</code>, <code>countries</code> (2-letter codes) and <code>devices</code> are optional.
        </div>
      </div>
      <div className="modal-actions">
        <button className="btn" onClick={() => navigator.clipboard?.writeText(curl).then(() => toast("Example copied"))}>Copy example</button>
        <button className="btn primary" onClick={closeModal}>Done</button>
      </div>
    </Modal>
  );
}

/* ---------------- settings ---------------- */

export function SettingsView({ site }: DashProps) {
  const { toast, refresh, openModal, closeModal } = useUi();
  const router = useRouter();
  const [name, setName] = useState(site.name);
  const [tz, setTz] = useState(site.timezone);
  const [snap, setSnap] = useState(!!site.auto_snapshot);
  const [theme, setTheme] = useState<"system" | "light" | "dark">("system");
  useEffect(() => {
    const t = document.documentElement.getAttribute("data-theme");
    setTheme(t === "light" || t === "dark" ? t : "system");
  }, []);
  const zones = TIMEZONES.includes(tz) ? TIMEZONES : [tz, ...TIMEZONES];

  async function save() {
    const r = await api(`/api/sites/${site.id}`, "PATCH", { name, timezone: tz, auto_snapshot: snap });
    toast("error" in r ? r.error : "Settings saved", "error" in r ? "error" : "ok");
    refresh();
  }
  function confirmDelete() {
    openModal(
      <Modal title={`Delete ${site.name}?`} desc="This permanently deletes the site, its sources and every day of history kept for it. Export a CSV first if you might want it.">
        <div className="modal-actions">
          <button className="btn" onClick={closeModal}>Cancel</button>
          <button
            className="btn danger"
            onClick={async () => {
              const r = await api(`/api/sites/${site.id}`, "DELETE");
              closeModal();
              if ("error" in r) return toast(r.error, "error");
              router.push("/app");
              router.refresh();
            }}
          >
            Delete site and history
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <>
      <p className="view-intro">Preferences for this site.</p>
      <div className="card">
        <div className="set-list">
          <div className="set-row">
            <div className="l"><div className="t">Site name</div><div className="d">Shown across the dashboard</div></div>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} aria-label="Site name" />
          </div>
          <div className="set-row">
            <div className="l"><div className="t">Time zone</div><div className="d">Your reporting time zone</div></div>
            <select value={tz} onChange={(e) => setTz(e.target.value)} aria-label="Time zone">
              {zones.map((z) => <option key={z}>{z}</option>)}
            </select>
          </div>
          <div className="set-row">
            <div className="l"><div className="t">Daily auto-snapshot</div><div className="d">Fetch and store a snapshot from connected sources every day</div></div>
            <button className="tgl" aria-pressed={snap} aria-label="Daily auto-snapshot" onClick={() => setSnap(!snap)}><span className="switch" /></button>
          </div>
          <div className="set-row">
            <div className="l"><div className="t">Theme</div><div className="d">Light, dark, or follow your system (this browser)</div></div>
            <select
              value={theme}
              aria-label="Theme"
              onChange={(e) => {
                const v = e.target.value as typeof theme;
                setTheme(v);
                applyTheme(v);
              }}
            >
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </div>
        </div>
        <div className="modal-actions" style={{ marginTop: 18 }}>
          <button className="btn primary" onClick={save}>Save changes</button>
        </div>
      </div>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Danger zone</h3>
            <div className="sub">Deleting a site removes all of its kept history.</div>
          </div>
          <button className="btn sm danger" onClick={confirmDelete}>Delete site</button>
        </div>
      </div>
    </>
  );
}
