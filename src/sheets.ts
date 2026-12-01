// Read-only access to the public Contracts Google Sheet (CSV export): MMS identity + Contracts MMR/tier.
// The sheet ID lives in D1 (settings.contracts_sheet_id), never in code.

import { oncePerRequest } from "./timing";

export interface ContractsRow {
  rscId: string;
  name: string;
  baseMmr: number | null;
  currentMmr: number | null;
  status: string;
  tier: string;
}

export interface MmsPlayer {
  rscId: string;
  name: string;
  discordId: string;
}


export class SheetNotConfigured extends Error {}

// Minimal RFC 4180 CSV parser (handles quoted fields, escaped quotes, newlines in quotes).
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

let sheetIdMem: { at: number; id: string } | null = null;
export async function getSheetId(db: D1Database): Promise<string> {
  if (sheetIdMem && Date.now() - sheetIdMem.at < RECHECK_MS) return sheetIdMem.id;
  const s = await db.prepare("SELECT contracts_sheet_id FROM settings WHERE id = 1").first<{ contracts_sheet_id: string | null }>();
  const id = s?.contracts_sheet_id?.trim();
  if (!id) throw new SheetNotConfigured("Contracts sheet ID is not set");
  sheetIdMem = { at: Date.now(), id };
  return id;
}

// ---- The sheet copy in D1 (migrations/0024_sheet_cache.sql) ----
// Requests read the copy (memory first, D1 next) and never wait on Google, except the very first read of a new sheet.
// When the copy is older than REFRESH_MS, one request refreshes it from Google in the background; rows are rewritten
// only when the sheet changed. If Google is down, the last good copy keeps being used.

const KEEP_COLS = { MMS: 3, Contracts: 10 } as const; // columns each tab needs (see loadMms, loadContracts)
type Tab = keyof typeof KEEP_COLS;
const REFRESH_MS = 10 * 60 * 1000; // copy older than this: refresh from Google in the background
const RECHECK_MS = 60 * 1000;      // a Worker instance checks D1 for a newer copy at most this often
const PART_ROWS = 2000;            // rows per stored part, to keep each D1 row small
const mem = new Map<string, { checked: number; version: string; rows: string[][] }>();
const waitUntils = new WeakMap<object, (p: Promise<unknown>) => void>();

/** Lets background refreshes outlive the response (ctx.waitUntil) for requests using this database handle. */
export function setWaitUntil(db: D1Database, fn: (p: Promise<unknown>) => void): void { waitUntils.set(db, fn); }

const noTable = (e: unknown) => /no such table/i.test(String((e as Error)?.message ?? e));

async function fetchCsv(sheetId: string, tab: string): Promise<string[][]> {
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Sheet fetch failed (${res.status})`);
  return parseCsv(await res.text());
}

/** Season number from the sheet's own title (e.g. "S27 RSC 3s Contracts"), or null. */
async function fetchSeason(sheetId: string): Promise<number | null> {
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/htmlview`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return null;
  const title = /<title>([^<]*)<\/title>/i.exec((await res.text()).slice(0, 20000))?.[1] ?? "";
  const m = /\bS(?:eason)?\s*(\d{1,3})\b/i.exec(title);
  return m ? Number(m[1]) : null;
}

async function hash(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Read the sheet from Google and update the D1 copy where it changed (one atomic batch). Throws if Google can't be read. */
async function refreshFromGoogle(db: D1Database, sheetId: string): Promise<void> {
  const now = Date.now();
  const [mms, contracts, season] = await Promise.all([fetchCsv(sheetId, "MMS"), fetchCsv(sheetId, "Contracts"), fetchSeason(sheetId).catch(() => null)]);
  const metaKeys = [`MMS:${sheetId}`, `Contracts:${sheetId}`, `season:${sheetId}`];
  const cur = new Map((await db.prepare("SELECT k, version FROM sheet_cache WHERE k IN (?, ?, ?)").bind(...metaKeys).all<{ k: string; version: string }>()).results.map((r) => [r.k, r.version]));
  const stmts: D1PreparedStatement[] = [];
  const upsertMeta = (k: string, version: string, body: string) => db.prepare("INSERT INTO sheet_cache (k, version, body, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET version = excluded.version, body = excluded.body, checked_at = excluded.checked_at").bind(k, version, body, now);
  const touch = (k: string) => db.prepare("UPDATE sheet_cache SET checked_at = ? WHERE k = ?").bind(now, k);
  for (const [tab, raw] of [["MMS", mms], ["Contracts", contracts]] as const) {
    const rows = dataRows(raw).map((r) => r.slice(0, KEEP_COLS[tab]));
    const parts: string[] = [];
    for (let i = 0; i < rows.length; i += PART_ROWS) parts.push(JSON.stringify(rows.slice(i, i + PART_ROWS)));
    const meta = `${tab}:${sheetId}`, version = await hash(parts.join("\n"));
    if (cur.get(meta) === version) { stmts.push(touch(meta)); continue; }
    stmts.push(db.prepare("DELETE FROM sheet_cache WHERE substr(k, 1, ?) = ?").bind(meta.length + 1, meta + ":"));
    parts.forEach((b, n) => stmts.push(db.prepare("INSERT INTO sheet_cache (k, body, version) VALUES (?, ?, ?)").bind(`${meta}:${version}#${n}`, b, version)));
    stmts.push(upsertMeta(meta, version, String(parts.length)));
  }
  if (season !== null) stmts.push(upsertMeta(`season:${sheetId}`, String(season), String(season)));
  else if (cur.has(`season:${sheetId}`)) stmts.push(touch(`season:${sheetId}`));
  // Drop the copy of any previous sheet (last season's ID).
  stmts.push(db.prepare("DELETE FROM sheet_cache WHERE k != 'sync' AND instr(k, ?) = 0").bind(":" + sheetId));
  await db.batch(stmts);
}

let inflight: Promise<void> | null = null;
/** One background refresh at a time per Worker instance, and one at a time site-wide (a lease row in D1). */
function refreshInBackground(db: D1Database, sheetId: string): void {
  if (inflight) return;
  inflight = (async () => {
    const now = Date.now();
    const lease = await db.prepare("INSERT INTO sheet_cache (k, checked_at) VALUES ('sync', ?) ON CONFLICT(k) DO UPDATE SET checked_at = excluded.checked_at WHERE sheet_cache.checked_at < ?").bind(now, now - 60_000).run();
    if (lease.meta.changes) await refreshFromGoogle(db, sheetId);
  })().catch((e) => console.error("Sheet refresh failed; the last copy stays in use:", String(e))).finally(() => { inflight = null; });
  const w = waitUntils.get(db);
  if (w) w(inflight);
}

/** A tab's rows (header rows removed, only the needed columns). Memory, then the D1 copy, then Google if there is no copy yet. */
async function loadTab(db: D1Database, sheetId: string, tab: Tab, retry = true): Promise<string[][]> {
  const meta = `${tab}:${sheetId}`;
  const m = mem.get(meta);
  if (m && Date.now() - m.checked < RECHECK_MS) return m.rows;
  let row: { version: string; body: string; checked_at: number } | null;
  try { row = await db.prepare("SELECT version, body, checked_at FROM sheet_cache WHERE k = ?").bind(meta).first(); }
  catch (e) { if (noTable(e)) return directTab(sheetId, tab); throw e; }
  if (!row) {
    // No copy of this sheet yet (new sheet ID or first run): read Google now. Only this first read waits.
    await refreshFromGoogle(db, sheetId);
    if (!retry) throw new Error("Sheet copy missing after refresh");
    return loadTab(db, sheetId, tab, false);
  }
  if (Date.now() - row.checked_at > REFRESH_MS) refreshInBackground(db, sheetId);
  if (m && m.version === row.version) { m.checked = Date.now(); return m.rows; }
  const keys = Array.from({ length: Number(row.body) || 0 }, (_, i) => `${meta}:${row!.version}#${i}`);
  const parts = keys.length ? (await db.prepare(`SELECT k, body FROM sheet_cache WHERE k IN (${keys.map(() => "?").join(", ")})`).bind(...keys).all<{ k: string; body: string }>()).results : [];
  if (parts.length !== keys.length) {
    // Replaced by a refresh between the two reads: use the copy already in memory, or read once more.
    if (m) return m.rows;
    if (retry) return loadTab(db, sheetId, tab, false);
    throw new Error("Sheet copy changed while reading");
  }
  const byKey = new Map(parts.map((p) => [p.k, p.body]));
  const rows = keys.flatMap((k) => JSON.parse(byKey.get(k)!) as string[][]);
  mem.set(meta, { checked: Date.now(), version: row.version, rows });
  return rows;
}

// Before migration 0024 is applied: read Google directly, cached in memory for 10 minutes (the old behaviour).
const direct = new Map<string, { at: number; rows: string[][] }>();
async function directTab(sheetId: string, tab: Tab): Promise<string[][]> {
  const key = `${sheetId}:${tab}`, hit = direct.get(key);
  if (hit && Date.now() - hit.at < REFRESH_MS) return hit.rows;
  const rows = dataRows(await fetchCsv(sheetId, tab)).map((r) => r.slice(0, KEEP_COLS[tab]));
  direct.set(key, { at: Date.now(), rows });
  return rows;
}

/** Current season number from the sheet's title. null if unknown; never throws, and waits on Google at most 0.8s (first run only). */
export async function sheetSeason(db: D1Database): Promise<number | null> {
  try {
    const sheetId = await getSheetId(db);
    const k = `season:${sheetId}`, m = mem.get(k);
    if (m && Date.now() - m.checked < RECHECK_MS) return m.rows.length ? Number(m.rows[0][0]) : null;
    const row = await db.prepare("SELECT body, checked_at FROM sheet_cache WHERE k = ?").bind(k).first<{ body: string; checked_at: number }>();
    if (row) {
      if (Date.now() - row.checked_at > REFRESH_MS) refreshInBackground(db, sheetId);
      mem.set(k, { checked: Date.now(), version: row.body, rows: [[row.body]] });
      return Number(row.body) || null;
    }
    refreshInBackground(db, sheetId);
    mem.set(k, { checked: Date.now(), version: "", rows: [] }); // don't ask again for a minute
    return null;
  } catch { return null; }
}

/** Re-read the sheet from Google now (the Refresh button, or a new sheet ID). Throws if Google can't be read. */
export async function refreshSheets(db: D1Database): Promise<void> {
  mem.clear(); direct.clear(); sheetIdMem = null;
  try { await refreshFromGoogle(db, await getSheetId(db)); }
  catch (e) { if (!noTable(e)) throw e; }
}

const dataRows = (rows: string[][]) => rows.filter((r) => (r[0] ?? "").trim() && (r[0] ?? "").trim().toLowerCase() !== "rsc id");

type TestRow = { rsc_id: string; name: string; mmr: number; tier: string | null };
/** Made-up players from test mode (empty outside a test event). Their Discord ID is blank so nobody can sign in as them. */
const testPlayers = (db: D1Database): Promise<TestRow[]> => oncePerRequest(db, "testPlayers", async () => {
  try { return (await db.prepare("SELECT rsc_id, name, mmr, tier FROM test_players").all<TestRow>()).results; } catch { return []; }
});

export async function loadMms(db: D1Database): Promise<MmsPlayer[]> {
  const fake = (await testPlayers(db)).map((p) => ({ rscId: p.rsc_id, name: p.name, discordId: "" }));
  let real: MmsPlayer[] = [];
  try { real = dataRows(await loadTab(db, await getSheetId(db), "MMS")).map((r) => ({ rscId: r[0].trim(), name: (r[1] ?? "").trim(), discordId: (r[2] ?? "").trim() })); }
  catch (e) { if (!fake.length) throw e; }
  return [...real, ...fake];
}

const num = (v: string | undefined) => {
  const n = Number((v ?? "").replace(/,/g, "").trim());
  return v && v.trim() !== "" && Number.isFinite(n) ? n : null;
};

export async function loadContracts(db: D1Database): Promise<ContractsRow[]> {
  const fake: ContractsRow[] = (await testPlayers(db)).map((p) => ({ rscId: p.rsc_id, name: p.name, baseMmr: p.mmr, currentMmr: p.mmr, status: "Active", tier: p.tier ?? "" }));
  let rows: string[][] = [];
  try { rows = await loadTab(db, await getSheetId(db), "Contracts"); } catch (e) { if (!fake.length) throw e; }
  return [...dataRows(rows).map((r) => ({
    rscId: r[0].trim(),
    name: (r[1] ?? "").trim(),
    baseMmr: num(r[4]),
    currentMmr: num(r[5]),
    status: (r[6] ?? "").trim(),
    tier: (r[9] ?? "").trim(),
  })), ...fake];
}

export async function findByDiscordId(db: D1Database, discordId: string): Promise<MmsPlayer | null> {
  return discordId ? (await loadMms(db)).find((p) => p.discordId === discordId) ?? null : null;
}

export async function findByRscId(db: D1Database, rscId: string): Promise<MmsPlayer | null> {
  return (await loadMms(db)).find((p) => p.rscId === rscId) ?? null;
}

export interface Rating { mmr: number | null; tier: string | null; source: "contracts" | "override" | "none" }

/** Effective MMR/tier for many players: Contracts sheet (Current MMR), else admin override from D1. */
export async function getRatings(db: D1Database, rscIds: string[]): Promise<Map<string, Rating>> {
  const contracts = new Map((await loadContracts(db)).map((c) => [c.rscId, c]));
  const { results } = await db.prepare("SELECT rsc_id, mmr, tier FROM mmr_overrides").all<{ rsc_id: string; mmr: number; tier: string | null }>();
  const overrides = new Map(results.map((o) => [o.rsc_id, o]));
  const out = new Map<string, Rating>();
  for (const id of rscIds) {
    const c = contracts.get(id);
    const o = overrides.get(id);
    if (c && c.currentMmr !== null) out.set(id, { mmr: c.currentMmr, tier: c.tier || o?.tier || null, source: "contracts" });
    else if (o) out.set(id, { mmr: o.mmr, tier: o.tier, source: "override" });
    else out.set(id, { mmr: null, tier: null, source: "none" });
  }
  return out;
}

export async function getPlayerRating(db: D1Database, rscId: string): Promise<Rating> {
  return (await getRatings(db, [rscId])).get(rscId)!;
}

export async function nameMap(db: D1Database): Promise<Map<string, string>> {
  try { return new Map((await loadMms(db)).map((p) => [p.rscId, p.name])); } catch { return new Map(); }
}
