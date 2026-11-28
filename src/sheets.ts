// Read-only access to the public Contracts Google Sheet (CSV export): MMS identity + Contracts MMR/tier.
// The sheet ID lives in D1 (settings.contracts_sheet_id), never in code.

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

const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; rows: string[][] }>();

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

export async function getSheetId(db: D1Database): Promise<string> {
  const s = await db.prepare("SELECT contracts_sheet_id FROM settings WHERE id = 1").first<{ contracts_sheet_id: string | null }>();
  const id = s?.contracts_sheet_id?.trim();
  if (!id) throw new SheetNotConfigured("Contracts sheet ID is not set");
  return id;
}

async function loadTab(sheetId: string, tab: string): Promise<string[][]> {
  const key = `${sheetId}:${tab}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Sheet fetch failed (${res.status})`);
  const rows = parseCsv(await res.text());
  cache.set(key, { at: Date.now(), rows });
  return rows;
}

let seasonCache: { at: number; n: number | null } | null = null;
let seasonLookup: Promise<number | null> | null = null;
async function lookupSeason(db: D1Database): Promise<number | null> {
  let n: number | null = null;
  try {
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${encodeURIComponent(await getSheetId(db))}/htmlview`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) {
      const title = /<title>([^<]*)<\/title>/i.exec((await res.text()).slice(0, 20000))?.[1] ?? "";
      const m = /\bS(?:eason)?\s*(\d{1,3})\b/i.exec(title);
      if (m) n = Number(m[1]);
    }
  } catch { /* the label is optional */ }
  seasonCache = { at: Date.now(), n: n ?? seasonCache?.n ?? null };
  return seasonCache.n;
}
/** Current season number, read from the Contracts sheet's own title (e.g. "S27 RSC 3s Contracts"). null if unknown; never throws.
 *  Waits at most 0.8s; a slower lookup finishes in the background (waitUntil) and fills the cache for the next request. */
export async function sheetSeason(db: D1Database, waitUntil?: (p: Promise<unknown>) => void): Promise<number | null> {
  const fresh = seasonCache && Date.now() - seasonCache.at < (seasonCache.n === null ? 5 * 60 * 1000 : 60 * 60 * 1000);
  if (fresh) return seasonCache!.n;
  if (!seasonLookup) {
    seasonLookup = lookupSeason(db).finally(() => { seasonLookup = null; });
    waitUntil?.(seasonLookup);
  }
  const stale = seasonCache?.n ?? null;
  return Promise.race([seasonLookup, new Promise<number | null>((r) => setTimeout(() => r(stale), 800))]);
}

export function clearSheetCache(): void {
  seasonCache = null;
  cache.clear();
}

const dataRows = (rows: string[][]) => rows.filter((r) => (r[0] ?? "").trim() && (r[0] ?? "").trim().toLowerCase() !== "rsc id");

type TestRow = { rsc_id: string; name: string; mmr: number; tier: string | null };
/** Made-up players from test mode (empty outside a test event). Their Discord ID is blank so nobody can sign in as them. */
const testPlayers = async (db: D1Database): Promise<TestRow[]> => {
  try { return (await db.prepare("SELECT rsc_id, name, mmr, tier FROM test_players").all<TestRow>()).results; } catch { return []; }
};

export async function loadMms(db: D1Database): Promise<MmsPlayer[]> {
  const fake = (await testPlayers(db)).map((p) => ({ rscId: p.rsc_id, name: p.name, discordId: "" }));
  let real: MmsPlayer[] = [];
  try { real = dataRows(await loadTab(await getSheetId(db), "MMS")).map((r) => ({ rscId: r[0].trim(), name: (r[1] ?? "").trim(), discordId: (r[2] ?? "").trim() })); }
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
  try { rows = await loadTab(await getSheetId(db), "Contracts"); } catch (e) { if (!fake.length) throw e; }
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
