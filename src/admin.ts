import { json, readBody } from "./http";
import { guildSettings } from "./guild";
import { oncePerRequest } from "./timing";
import type { Session } from "./session";
import { loadContracts, loadMms, refreshSheets, SheetNotConfigured } from "./sheets";
import { handleHistoryAdmin } from "./history";
import { handleReviewAdmin } from "./review";
import { handleRemoveTeam, handleSeriesAdmin } from "./series";
import { handleTournamentAdmin } from "./tournament";
import { handleSubAdmin, subTeamId } from "./subs";
import { handleTestAdmin } from "./testmode";
import { handleUpcomingAdmin } from "./upcoming";

/**
 * admin  = the whole site (maintenance mode, Contracts sheet, tier order, who the Admins and Heads are, clearing the audit log).
 * head   = Events Committee Head: everything about events, history, players and committee members.
 * member = Events Committee Member: hosts events.
 */
export type Role = "admin" | "head" | "member";
export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", head: "Events Committee Head", member: "Events Committee Member" };
const ROLES: Role[] = ["admin", "head", "member"];

/** The staff role of a Discord account, or null for everyone else. */
export async function getRole(db: D1Database, discordId: string): Promise<Role | null> {
  // Paused staff (signed in while not in the RSC Discord) have no staff access until a Head or an Admin restores them.
  return oncePerRequest(db, "role:" + discordId, async () => {
    const r = await db.prepare("SELECT role FROM admins WHERE discord_id = ? AND paused_at IS NULL").bind(discordId).first<{ role: Role }>();
    return r ? r.role : null;
  });
}

/** Any staff (head or member). */
export async function isAdmin(db: D1Database, discordId: string): Promise<boolean> {
  return (await getRole(db, discordId)) !== null;
}

// What an Events Committee Member may call. Everything else is for heads only, so a new endpoint is safe by default.
// Rules marked "checked below" have extra conditions in handleAdmin.
const MEMBER_OK: [string, RegExp][] = [
  ["GET", /^\/api\/admin\/settings$/], ["POST", /^\/api\/admin\/refresh$/], ["GET", /^\/api\/admin\/admins$/], ["GET", /^\/api\/admin\/history$/],
  ["POST", /^\/api\/admin\/tournament$/], ["PUT", /^\/api\/admin\/tournament$/], ["POST", /^\/api\/admin\/tournament\/status$/],
  ["DELETE", /^\/api\/admin\/tournament$/], // only a finished tournament (checked below)
  ["DELETE", /^\/api\/admin\/tournament\/signups\/[A-Za-z0-9]+$/], ["POST", /^\/api\/admin\/teams\/\d+\/name$/],
  ["POST", /^\/api\/admin\/tournament\/(signups|teams)$/], ["DELETE", /^\/api\/admin\/tournament\/teams\/\d+$/],
  ["POST", /^\/api\/admin\/teams\/\d+\/remove$/], // not their own team (checked below)
  ["POST", /^\/api\/admin\/review\/[a-z/0-9]+$/], ["DELETE", /^\/api\/admin\/review\/teams\/\d+$/],
  ["POST", /^\/api\/admin\/series\/\d+$/], // not their own series (checked below)
  ["POST", /^\/api\/admin\/test\/(players|play)$/], // test events only (checked in the handler)
  ["POST", /^\/api\/admin\/teams\/\d+\/sub$/], // not on their own team (checked below)
  ["PUT", /^\/api\/admin\/events\/\d+$/], // official flag only (checked below)
  ["GET", /^\/api\/admin\/events\/\d+\/export$/],
  // Upcoming events (committee hosts manage them). The webhook test and the role ID setting stay Head-only.
  ["GET", /^\/api\/admin\/upcoming$/], ["POST", /^\/api\/admin\/upcoming$/], ["PUT", /^\/api\/admin\/upcoming\/\d+$/], ["DELETE", /^\/api\/admin\/upcoming\/\d+$/],
  ["POST", /^\/api\/admin\/upcoming\/\d+\/(announce|start|reopen)$/],
];
const memberMay = (method: string, path: string) => MEMBER_OK.some(([m, re]) => m === method && re.test(path));

// What only an Admin may call: changes to the site itself. Staff management is scoped by role inside its routes.
const ADMIN_ONLY: [string, RegExp][] = [
  ["PUT", /^\/api\/admin\/settings$/], // maintenance mode, Contracts sheet, tier order
  ["DELETE", /^\/api\/admin\/audit$/], // clearing the audit log
];
const adminOnly = (method: string, path: string) => ADMIN_ONLY.some(([m, re]) => m === method && re.test(path));
const HEAD_OR_ADMIN = "Only an Events Committee Head or an Admin can do that.";

/** One line for the audit log. */
async function describe(db: D1Database, method: string, path: string, b: Record<string, unknown> | null, deletedTitle: string | null = null): Promise<{ action: string; detail: string | null }> {
  const x = b ?? {};
  const names = async (sid: string) => {
    const r = await db.prepare("SELECT ta.name AS a, tb.name AS b FROM series s LEFT JOIN teams ta ON ta.id = s.team_a LEFT JOIN teams tb ON tb.id = s.team_b WHERE s.id = ?").bind(Number(sid)).first<{ a: string | null; b: string | null }>();
    return r ? `${r.a ?? "?"} vs ${r.b ?? "?"}` : `series ${sid}`;
  };
  if (path === "/api/admin/test/players") return { action: "Added test players", detail: `${x.count}${x.teams ? " (as teams)" : ""}` };
  if (path === "/api/admin/test/play") return { action: "Auto-played results", detail: x.all ? "whole bracket" : "one round" };
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^\/api\/admin\/series\/(\d+)$/))) {
    const who = await names(m[1]);
    return { action: x.clear ? "Cleared a result" : x.forfeit ? "Entered a forfeit" : "Entered a result", detail: x.clear ? who : x.forfeit ? `${who}: forfeit by ${x.forfeit === "a" ? "first" : "second"} team` : `${who}: ${x.scoreA}-${x.scoreB}` };
  }
  if (path === "/api/admin/upcoming" && method === "POST") return { action: "Added an upcoming event", detail: String(x.title ?? "") };
  if (path === "/api/admin/upcoming/settings") {
    const labels = Array.isArray(x.roles) ? (x.roles as { label?: unknown }[]).map((r) => String(r?.label ?? "")).filter(Boolean) : [];
    return { action: "Set the Discord announcement roles", detail: `${labels.length ? labels.join(", ") : "(none)"}${x.everyoneOk === true ? "; @everyone allowed" : ""}` };
  }
  if (path === "/api/admin/upcoming/test") return { action: "Sent a Discord test message", detail: null };
  if ((m = path.match(/^\/api\/admin\/upcoming\/(\d+)(?:\/(announce|start|reopen))?$/))) {
    const e = await db.prepare("SELECT title FROM upcoming_events WHERE id = ?").bind(Number(m[1])).first<{ title: string }>();
    const label = e?.title ?? deletedTitle ?? `event ${m[1]}`;
    return { action: m[2] === "announce" ? "Announced an upcoming event to Discord" : m[2] === "start" ? "Started an upcoming event" : m[2] === "reopen" ? "Returned an event to the upcoming list" : method === "DELETE" ? "Removed an upcoming event" : "Edited an upcoming event", detail: label };
  }
  if (path === "/api/admin/tournament/status") {
    // Starting a member's event names who approved it (a Head's or an Admin's own Start approves it).
    const a = x.status === "live" ? await db.prepare("SELECT approved_name AS n FROM tournament WHERE id = 1 AND needs_approval = 1").first<{ n: string | null }>() : null;
    return { action: "Changed tournament status", detail: String(x.status ?? "") + (a ? ` (approved by ${a.n ?? "staff"})` : "") };
  }
  if (path === "/api/admin/tournament/approve") {
    const t = await db.prepare("SELECT name FROM tournament WHERE id = 1").first<{ name: string }>();
    return { action: "Approved the event to start", detail: t?.name ?? null };
  }
  if (path === "/api/admin/tournament" && method === "POST") return { action: "Created a tournament", detail: String(x.name ?? "") };
  if (path === "/api/admin/tournament" && method === "PUT") return { action: "Saved tournament settings", detail: x.name ? String(x.name) : null };
  if (path === "/api/admin/tournament" && method === "DELETE") return { action: "Cleared the tournament", detail: null };
  if (path.startsWith("/api/admin/tournament/signups/")) return { action: "Removed a signup", detail: path.split("/").pop() ?? null };
  if (path === "/api/admin/tournament/signups") return { action: "Added a player (staff)", detail: String(x.rscId ?? "") };
  if (path === "/api/admin/tournament/teams") return { action: "Added a team (staff)", detail: `${x.name || "(random name)"}: ${Array.isArray(x.members) ? x.members.join(", ") : ""}` };
  if ((m = path.match(/^\/api\/admin\/tournament\/teams\/(\d+)$/))) return { action: "Removed a team before review", detail: m[1] };
  if ((m = path.match(/^\/api\/admin\/teams\/(\d+)\/remove$/))) {
    const tm = await db.prepare("SELECT name FROM teams WHERE id = ?").bind(Number(m[1])).first<{ name: string }>();
    return { action: "Removed a team from the bracket (forfeits)", detail: tm?.name ?? m[1] };
  }
  if (/^\/api\/admin\/teams\/\d+\/name$/.test(path)) return { action: "Renamed a team", detail: String(x.name || "(random)") };
  if (/^\/api\/admin\/teams\/\d+\/sub$/.test(path)) {
    const tm = await db.prepare("SELECT name FROM teams WHERE id = ?").bind(subTeamId(path)).first<{ name: string }>();
    const nm = async (id: unknown) => (await db.prepare("SELECT snap_name AS n FROM team_members WHERE rsc_id = ? UNION ALL SELECT out_name FROM team_subs WHERE out_rsc = ? LIMIT 1").bind(String(id), String(id)).first<{ n: string | null }>())?.n ?? String(id);
    return { action: "Substituted a player", detail: `${tm?.name ?? "team"}: ${await nm(x.outRsc)} → ${await nm(String(x.inRsc ?? "").toUpperCase())}` };
  }
  if (path.startsWith("/api/admin/review/")) return { action: "Team review change", detail: path.replace("/api/admin/review/", "") };
  if (path === "/api/admin/admins" && method === "POST") return { action: "Added or changed staff", detail: `${x.discordId} as ${ROLE_LABEL[x.role as Role] ?? String(x.role)}` };
  if ((m = path.match(/^\/api\/admin\/admins\/(\d+)\/restore$/))) return { action: "Restored paused staff access", detail: m[1] };
  if ((m = path.match(/^\/api\/admin\/admins\/(\d+)$/))) return { action: "Removed staff", detail: m[1] };
  if (path === "/api/admin/settings") return { action: x.maintenance !== undefined ? ((x.maintenance as { on?: boolean }).on ? "Turned maintenance mode on" : "Turned maintenance mode off") : x.sheetId !== undefined ? "Changed the Contracts sheet" : "Changed the tier order", detail: null };
  if (path === "/api/admin/points") return { action: "Changed leaderboard points", detail: null };
  if (path.startsWith("/api/admin/seasons")) return { action: "Changed seasons", detail: method };
  if ((m = path.match(/^\/api\/admin\/events\/(\d+)$/))) {
    const ev = await db.prepare("SELECT name FROM events WHERE id = ?").bind(Number(m[1])).first<{ name: string }>();
    return { action: method === "DELETE" ? "Deleted an archived event" : x.official !== undefined ? (x.official ? "Made an event official" : "Made an event unofficial") : "Edited an archived event", detail: ev?.name ?? m[1] };
  }
  if (path.startsWith("/api/admin/overrides")) return { action: "Changed an MMR override", detail: String(x.rscId ?? path.split("/").pop() ?? "") };
  if (path.startsWith("/api/admin/links")) return { action: method === "POST" ? "Linked an account" : "Unlinked an account", detail: String(x.rscId ?? path.split("/").pop() ?? "") };
  return { action: `${method} ${path}`, detail: null };
}

/** Accepts a bare sheet ID or a full Google Sheets URL. */
function parseSheetId(input: string): string | null {
  const s = input.trim();
  const m = s.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  const id = m ? m[1] : s;
  return /^[A-Za-z0-9_-]{20,}$/.test(id) ? id : null;
}

async function getSettings(db: D1Database) {
  const s = await db.prepare("SELECT contracts_sheet_id, tier_order, maintenance_on AS on_, maintenance_message AS msg FROM settings WHERE id = 1")
    .first<{ contracts_sheet_id: string | null; tier_order: string; on_: number; msg: string | null }>();
  let tierOrder: string[] = [];
  try { tierOrder = JSON.parse(s?.tier_order ?? "[]"); } catch { /* keep empty */ }
  return { sheetId: s?.contracts_sheet_id ?? "", tierOrder, maintenance: { on: !!s?.on_, message: s?.msg ?? "" } };
}

/** Fetches both tabs and reports what was found, so admins can verify a new sheet ID. */
async function sheetStatus(db: D1Database) {
  try {
    const [mms, contracts] = await Promise.all([loadMms(db), loadContracts(db)]);
    const tiers = [...new Set(contracts.map((c) => c.tier).filter(Boolean))];
    const contractIds = new Set(contracts.map((c) => c.rscId));
    return {
      ok: true,
      mmsPlayers: mms.length,
      contractsPlayers: contracts.length,
      mmsMissingFromContracts: mms.filter((p) => !contractIds.has(p.rscId)).length,
      tiersFound: tiers,
    };
  } catch (e) {
    if (e instanceof SheetNotConfigured) return { ok: false, error: "Sheet ID not set." };
    return { ok: false, error: "Couldn't read the sheet. Check the ID and that it's shared as 'anyone with the link can view', and that it has MMS and Contracts tabs." };
  }
}

export interface AdminExtra { webhook?: string | null; local: boolean; origin: string }

export async function handleAdmin(req: Request, db: D1Database, session: Session | null, path: string, extra: AdminExtra = { local: false, origin: "" }): Promise<Response> {
  if (!session) return json({ error: "Not signed in" }, 401);
  const role = await getRole(db, session.discordId);
  if (!role) return json({ error: "Staff only" }, 403);

  // Read the body once so it can be checked and logged, then hand the handlers a fresh copy.
  let body: Record<string, unknown> | null = null;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const raw = await req.text();
    try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
    req = new Request(req.url, { method: req.method, headers: req.headers, body: raw || undefined });
  }

  if (role !== "admin" && adminOnly(req.method, path)) return json({ error: "Only an Admin can do that." }, 403);
  if (role === "member") {
    if (!memberMay(req.method, path)) return json({ error: HEAD_OR_ADMIN }, 403);
    if (req.method === "DELETE" && path === "/api/admin/tournament") {
      const t = await db.prepare("SELECT status, json_extract(config, '$.test') AS test FROM tournament WHERE id = 1").first<{ status: string; test: number | null }>();
      if (t && t.status !== "complete" && !t.test) return json({ error: "Committee members can clear a finished tournament but not delete one. Ask a Committee Head." }, 403);
    }
    if (req.method === "POST" && path === "/api/admin/tournament/status") {
      const t = await db.prepare("SELECT status, json_extract(config, '$.test') AS test FROM tournament WHERE id = 1").first<{ status: string; test: number | null }>();
      if (t?.status === "complete" && !t.test) return json({ error: "Reopening a finished tournament deletes its results and history. Ask a Committee Head." }, 403);
    }
    if (req.method === "PUT" && path.startsWith("/api/admin/events/") && Object.keys(body ?? {}).some((k) => k !== "official"))
      return json({ error: "Only an Events Committee Head or an Admin can edit archived events." }, 403);
    const sm = path.match(/^\/api\/admin\/series\/(\d+)$/);
    if (sm) {
      // No scoring your own match: a member who is playing in a series can't enter or change its result.
      const mine = await db.prepare("SELECT 1 FROM series s JOIN team_members tm ON tm.team_id IN (s.team_a, s.team_b) JOIN links l ON l.rsc_id = tm.rsc_id WHERE s.id = ? AND l.discord_id = ?").bind(Number(sm[1]), session.discordId).first();
      if (mine) return json({ error: "You're playing in this series, so you can't enter its result. Ask another committee member or a Committee Head." }, 403);
    }
    if (/^\/api\/admin\/teams\/\d+\/remove$/.test(path)) {
      const mine = await db.prepare("SELECT 1 FROM team_members tm JOIN links l ON l.rsc_id = tm.rsc_id WHERE tm.team_id = ? AND tm.accepted = 1 AND l.discord_id = ?").bind(Number(path.split("/")[4]), session.discordId).first();
      if (mine) return json({ error: "You're on this team, so you can't remove it. Ask another committee member or a Committee Head." }, 403);
    }
    // Same rule for team review and late changes: a member who is playing can't move, add or remove themselves,
    // or change their own team's roster. Whole-event rebalancing stays allowed (it isn't aimed at one team).
    const rosterIds: unknown[] = [], rosterTeams: number[] = [];
    if (req.method === "POST" && path === "/api/admin/review/swap") rosterIds.push(body?.a, body?.b);
    else if (req.method === "POST" && path === "/api/admin/review/bench") rosterIds.push(body?.rscId);
    else if (req.method === "POST" && path === "/api/admin/review/place") { rosterIds.push(body?.rscId); rosterTeams.push(Number(body?.teamId)); }
    else if (req.method === "POST" && path === "/api/admin/tournament/signups") rosterIds.push(body?.rscId);
    else if (req.method === "POST" && path === "/api/admin/tournament/teams") rosterIds.push(...(Array.isArray(body?.members) ? body.members : []));
    else if (req.method === "DELETE" && /^\/api\/admin\/(review|tournament)\/teams\/\d+$/.test(path)) rosterTeams.push(Number(path.split("/").pop()));
    if (rosterIds.length || rosterTeams.length) {
      const myRsc = (await db.prepare("SELECT rsc_id FROM links WHERE discord_id = ?").bind(session.discordId).first<{ rsc_id: string }>())?.rsc_id;
      if (myRsc) {
        const teamOfId = async (id: string) => (await db.prepare("SELECT team_id FROM team_members WHERE rsc_id = ? AND accepted = 1").bind(id).first<{ team_id: number }>())?.team_id ?? null;
        const ids = rosterIds.map((x) => String(x ?? "").trim().toUpperCase()).filter(Boolean);
        const myTeam = await teamOfId(myRsc);
        const touched = myTeam === null ? [] : [...rosterTeams, ...(await Promise.all(ids.map(teamOfId)))];
        if (ids.includes(myRsc.toUpperCase()) || (myTeam !== null && touched.includes(myTeam)))
          return json({ error: "You're playing in this event, so you can't change your own team or add, move or remove yourself. Ask another committee member or a Committee Head." }, 403);
      }
    }
    if (/^\/api\/admin\/teams\/\d+\/sub$/.test(path)) {
      const mine = await db.prepare("SELECT 1 FROM team_members tm JOIN links l ON l.rsc_id = tm.rsc_id WHERE tm.team_id = ? AND tm.accepted = 1 AND l.discord_id = ?").bind(subTeamId(path), session.discordId).first();
      if (mine) return json({ error: "You're on this team, so you can't change its roster. Ask another committee member or a Committee Head." }, 403);
      const me = await db.prepare("SELECT rsc_id FROM links WHERE discord_id = ?").bind(session.discordId).first<{ rsc_id: string }>();
      if (me && String(body?.inRsc ?? "").trim().toUpperCase() === me.rsc_id) return json({ error: "You can't sub yourself onto a team. Ask another committee member or a Committee Head." }, 403);
    }
  }

  // Read before routing: clearing a test event removes the tournament row.
  const isTest = req.method !== "GET" && !!(await db.prepare("SELECT 1 FROM tournament WHERE json_extract(config, '$.test') = 1").first());
  // A deleted upcoming event is gone by the time the audit line is written, so read its title first.
  const upDel = req.method === "DELETE" ? path.match(/^\/api\/admin\/upcoming\/(\d+)$/) : null;
  const deletedTitle = upDel ? (await db.prepare("SELECT title FROM upcoming_events WHERE id = ?").bind(Number(upDel[1])).first<{ title: string }>())?.title ?? null : null;
  const res = await route(req, db, session, role, path, extra);
  if (req.method !== "GET" && res.status < 400 && !(path === "/api/admin/audit" && req.method === "DELETE")) { // clearing writes its own entry
    try {
      const d = await describe(db, req.method, path, body, deletedTitle);
      await db.prepare("INSERT INTO audit_log (discord_id, name, role, action, detail) VALUES (?, ?, ?, ?, ?)").bind(session.discordId, session.username, role, (isTest ? "[TEST] " : "") + d.action, d.detail).run();
    } catch { /* never fail the action because logging failed */ }
  }
  return res;
}

async function route(req: Request, db: D1Database, session: Session, role: Role, path: string, extra: AdminExtra): Promise<Response> {
  if (path === "/api/admin/audit" && req.method === "GET") {
    if (role === "member") return json({ error: HEAD_OR_ADMIN }, 403);
    const before = Number(new URL(req.url).searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
    const { results } = await db.prepare("SELECT id, at, discord_id AS discordId, name, role, action, detail FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT 100").bind(before).all();
    return json({ entries: results });
  }
  if (path === "/api/admin/audit" && req.method === "DELETE") {
    if (role !== "admin") return json({ error: "Only an Admin can do that." }, 403);
    const n = (await db.prepare("SELECT COUNT(*) AS n FROM audit_log").first<{ n: number }>())?.n ?? 0;
    // Delete and record who did it in one batch, so the log is never left without that entry.
    await db.batch([
      db.prepare("DELETE FROM audit_log"),
      db.prepare("INSERT INTO audit_log (discord_id, name, role, action, detail) VALUES (?, ?, ?, 'Cleared the audit log', ?)").bind(session.discordId, session.username, role, `${n} ${n === 1 ? "entry" : "entries"} deleted`),
    ]);
    return json({ ok: true, cleared: n });
  }

  if (path === "/api/admin/settings" && req.method === "GET") {
    return json({ ...(await getSettings(db)), status: await sheetStatus(db) });
  }

  if (path === "/api/admin/settings" && req.method === "PUT") {
    const body = await readBody<{ sheetId?: string; tierOrder?: string[]; maintenance?: { on?: boolean; message?: string } }>(req);
    if (!body) return json({ error: "Invalid JSON" }, 400);
    if (body.maintenance !== undefined) {
      const msg = String(body.maintenance.message ?? "").trim().slice(0, 300);
      await db.prepare("UPDATE settings SET maintenance_on = ?, maintenance_message = ? WHERE id = 1").bind(body.maintenance.on ? 1 : 0, msg || null).run();
    }
    if (body.sheetId !== undefined) {
      const id = parseSheetId(body.sheetId);
      if (!id) return json({ error: "That doesn't look like a Google Sheet ID or URL." }, 400);
      await db.prepare("UPDATE settings SET contracts_sheet_id = ? WHERE id = 1").bind(id).run();
    }
    if (body.tierOrder !== undefined) {
      if (!Array.isArray(body.tierOrder)) return json({ error: "tierOrder must be a list" }, 400);
      const tiers = body.tierOrder.map((t) => String(t).trim()).filter(Boolean);
      if (new Set(tiers.map((t) => t.toLowerCase())).size !== tiers.length) return json({ error: "Duplicate tier names." }, 400);
      await db.prepare("UPDATE settings SET tier_order = ? WHERE id = 1").bind(JSON.stringify(tiers)).run();
    }
    // A new sheet ID: copy it from Google now (sheetStatus below reports if that failed).
    if (body.sheetId !== undefined) { try { await refreshSheets(db); } catch { /* reported by sheetStatus */ } }
    return json({ ...(await getSettings(db)), status: await sheetStatus(db) });
  }

  const upAdmin = await handleUpcomingAdmin(req, db, path, { ...extra, discordId: session.discordId, role });
  if (upAdmin) return upAdmin;
  const tAdmin = await handleTournamentAdmin(req, db, path, { discordId: session.discordId, name: session.username, role });
  if (tAdmin) return tAdmin;
  const rAdmin = await handleReviewAdmin(req, db, path);
  if (rAdmin) return rAdmin;
  const hAdmin = await handleHistoryAdmin(req, db, path);
  if (hAdmin) return hAdmin;
  const subAdmin = await handleSubAdmin(req, db, path);
  if (subAdmin) return subAdmin;
  const testAdmin = await handleTestAdmin(req, db, path);
  if (testAdmin) return testAdmin;
  const rmTeam = await handleRemoveTeam(req, db, path);
  if (rmTeam) return rmTeam;
  const sAdmin = await handleSeriesAdmin(req, db, session.discordId, path);
  if (sAdmin) return sAdmin;

  // --- MMR overrides (for players with no Contracts row) ---
  if (path === "/api/admin/overrides" && req.method === "GET") {
    const { results } = await db.prepare("SELECT rsc_id AS rscId, mmr, tier FROM mmr_overrides ORDER BY rowid").all<{ rscId: string; mmr: number; tier: string | null }>();
    let names = new Map<string, string>();
    try { names = new Map((await loadMms(db)).map((p) => [p.rscId, p.name])); } catch { /* sheet unavailable */ }
    return json({ overrides: results.map((r) => ({ ...r, name: names.get(r.rscId) ?? null })) });
  }

  if (path === "/api/admin/overrides" && req.method === "PUT") {
    const body = await readBody<{ rscId?: string; mmr?: number; tier?: string | null }>(req);
    const rscId = String(body?.rscId ?? "").trim();
    const mmr = Number(body?.mmr);
    if (!rscId) return json({ error: "RSC ID is required." }, 400);
    if (!Number.isInteger(mmr) || mmr < 0 || mmr > 20000) return json({ error: "MMR must be a whole number." }, 400);
    let tier: string | null = String(body?.tier ?? "").trim() || null;
    if (tier) {
      const order = (await getSettings(db)).tierOrder;
      const hit = order.find((t) => t.toLowerCase() === tier!.toLowerCase());
      if (!hit) return json({ error: "Tier must be one of the tiers in the tier order." }, 400);
      tier = hit;
    }
    try { if (!(await loadMms(db)).some((p) => p.rscId === rscId)) return json({ error: "That RSC ID isn't in the MMS sheet." }, 404); }
    catch { return json({ error: "Couldn't read the sheet." }, 503); }
    await db.prepare("INSERT INTO mmr_overrides (rsc_id, mmr, tier) VALUES (?, ?, ?) ON CONFLICT(rsc_id) DO UPDATE SET mmr = excluded.mmr, tier = excluded.tier").bind(rscId, mmr, tier).run();
    return json({ ok: true });
  }

  const delOv = path.match(/^\/api\/admin\/overrides\/([A-Za-z0-9]+)$/);
  if (delOv && req.method === "DELETE") {
    await db.prepare("DELETE FROM mmr_overrides WHERE rsc_id = ?").bind(delOv[1]).run();
    return json({ ok: true });
  }

  // --- Manual identity links ---
  if (path === "/api/admin/links" && req.method === "GET") {
    let names = new Map<string, string>();
    try { names = new Map((await loadMms(db)).map((p) => [p.rscId, p.name])); } catch { /* sheet unavailable */ }
    // ?q= searches every link (not just the latest 200) by player name, RSC ID or Discord ID.
    const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 64);
    const cols = "SELECT discord_id AS discordId, rsc_id AS rscId, linked_by AS linkedBy FROM links";
    let rows: { discordId: string; rscId: string; linkedBy: string | null }[];
    if (q) {
      const ids = [...names].filter(([id, name]) => id.toLowerCase().includes(q) || name.toLowerCase().includes(q)).map(([id]) => id).slice(0, 500);
      // One JSON array instead of an IN (?, ?, …) list: D1 caps bound parameters at 100.
      rows = (await db.prepare(`${cols} WHERE rsc_id IN (SELECT value FROM json_each(?1)) OR lower(rsc_id) LIKE ?2 ESCAPE '\\' OR discord_id LIKE ?2 ESCAPE '\\' ORDER BY linked_at DESC LIMIT 200`)
        .bind(JSON.stringify(ids), `%${q.replace(/[\\%_]/g, "\\$&")}%`).all<{ discordId: string; rscId: string; linkedBy: string | null }>()).results;
    } else {
      rows = (await db.prepare(`${cols} ORDER BY linked_at DESC LIMIT 200`).all<{ discordId: string; rscId: string; linkedBy: string | null }>()).results;
    }
    return json({ links: rows.map((r) => ({ ...r, name: names.get(r.rscId) ?? null, manual: !!r.linkedBy })) });
  }

  if (path === "/api/admin/links" && req.method === "POST") {
    const body = await readBody<{ discordId?: string; rscId?: string }>(req);
    const discordId = String(body?.discordId ?? "").trim();
    const rscId = String(body?.rscId ?? "").trim();
    if (!/^\d{15,25}$/.test(discordId)) return json({ error: "Discord ID must be a number." }, 400);
    try { if (!(await loadMms(db)).some((p) => p.rscId === rscId)) return json({ error: "That RSC ID isn't in the MMS sheet." }, 404); }
    catch { return json({ error: "Couldn't read the sheet." }, 503); }
    try {
      await db.prepare("INSERT INTO links (discord_id, rsc_id, linked_by) VALUES (?, ?, ?)").bind(discordId, rscId, session.discordId).run();
    } catch { return json({ error: "That Discord account or RSC ID is already linked. Remove the old link first." }, 409); }
    return json({ ok: true });
  }

  const delLink = path.match(/^\/api\/admin\/links\/(\d+)$/);
  if (delLink && req.method === "DELETE") {
    await db.prepare("DELETE FROM links WHERE discord_id = ?").bind(delLink[1]).run();
    return json({ ok: true });
  }

  if (path === "/api/admin/refresh" && req.method === "POST") {
    // The Refresh button: re-read the sheet from Google now instead of waiting for the background refresh.
    let refreshError: string | null = null;
    try { await refreshSheets(db); } catch { refreshError = "Couldn't reach the Google Sheet just now; the last saved copy is still in use."; }
    return json({ status: await sheetStatus(db), ...(refreshError ? { refreshError } : {}) });
  }

  if (path === "/api/admin/admins" && req.method === "GET") {
    const { results } = await db.prepare("SELECT discord_id AS discordId, label, protected, role, paused_at AS pausedAt, last_seen AS lastSeen FROM admins ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'head' THEN 1 ELSE 2 END, rowid").all();
    return json({ admins: results, guildCheck: !!(await guildSettings(db)).active });
  }

  // Staff management. Admins manage everyone. Events Committee Heads manage committee members only: they can't add,
  // change or remove a Head or an Admin, or make anyone one. Nobody changes their own role, a protected account's role
  // never changes, and the last active Admin can't be demoted or removed.
  const target = async (id: string) => db.prepare("SELECT role, protected, paused_at FROM admins WHERE discord_id = ?").bind(id).first<{ role: Role; protected: number; paused_at: string | null }>();
  // The last-Admin rule is also part of each write (count and change in one statement), so two requests at once
  // can't both pass the check and leave no active Admin.
  const OTHER_ADMIN = "(SELECT COUNT(*) FROM admins WHERE role = 'admin' AND paused_at IS NULL) > 1";
  const activeAdmins = async () => (await db.prepare("SELECT COUNT(*) AS n FROM admins WHERE role = 'admin' AND paused_at IS NULL").first<{ n: number }>())?.n ?? 0;
  const ONLY_ADMIN_STAFF = "Only an Admin can add, change or remove Heads and Admins.";

  // Restore staff access that was paused because the person signed in while not in the RSC Discord.
  const rest = path.match(/^\/api\/admin\/admins\/(\d+)\/restore$/);
  if (rest && req.method === "POST") {
    const tg = await target(rest[1]);
    if (role !== "admin" && tg && tg.role !== "member") return json({ error: ONLY_ADMIN_STAFF }, 403);
    const r = await db.prepare("UPDATE admins SET paused_at = NULL WHERE discord_id = ? AND paused_at IS NOT NULL").bind(rest[1]).run();
    if (!r.meta.changes) return json({ error: "That staff member isn't paused." }, 400);
    return json({ ok: true });
  }

  if (path === "/api/admin/admins" && req.method === "POST") {
    const body = await readBody<{ discordId?: string; label?: string; role?: string }>(req);
    const id = String(body?.discordId ?? "").trim();
    if (!/^\d{15,25}$/.test(id)) return json({ error: "Discord ID must be a number (enable Developer Mode, right-click user → Copy User ID)." }, 400);
    const newRole = ROLES.find((r) => r === body?.role);
    if (!newRole) return json({ error: "Pick a role: Admin, Events Committee Head or Events Committee Member." }, 400);
    const label = String(body?.label ?? "").trim().slice(0, 60) || null;
    const existing = await target(id);
    if (role !== "admin" && (newRole !== "member" || (existing && existing.role !== "member"))) return json({ error: ONLY_ADMIN_STAFF }, 403);
    if (existing && existing.role !== newRole) {
      if (id === session.discordId) return json({ error: "You can't change your own role. Ask an Admin." }, 400);
      if (existing.protected) return json({ error: "This account is protected: its role can't be changed." }, 400);
      if (existing.role === "admin" && !existing.paused_at && (await activeAdmins()) <= 1) return json({ error: "Can't demote the last Admin." }, 400);
    }
    const w = await db.prepare(`INSERT INTO admins (discord_id, label, role) VALUES (?, ?, ?) ON CONFLICT(discord_id) DO UPDATE SET label = COALESCE(excluded.label, admins.label), role = excluded.role
      WHERE (admins.protected = 0 OR admins.role = excluded.role)
      AND (admins.role != 'admin' OR excluded.role = 'admin' OR admins.paused_at IS NOT NULL OR ${OTHER_ADMIN})`).bind(id, label, newRole).run();
    if (!w.meta.changes) return json({ error: "Can't demote the last Admin." }, 400);
    return json({ ok: true });
  }

  const del = path.match(/^\/api\/admin\/admins\/(\d+)$/);
  if (del && req.method === "DELETE") {
    const tg = await target(del[1]);
    if (tg?.protected) return json({ error: "This account is protected and can't be removed." }, 400);
    if (del[1] === session.discordId) return json({ error: "You can't remove yourself. Ask an Admin." }, 400);
    if (role !== "admin" && tg && tg.role !== "member") return json({ error: ONLY_ADMIN_STAFF }, 403);
    if (tg?.role === "admin" && !tg.paused_at && (await activeAdmins()) <= 1) return json({ error: "Can't remove the last Admin." }, 400);
    const w = await db.prepare(`DELETE FROM admins WHERE discord_id = ? AND protected = 0 AND (role != 'admin' OR paused_at IS NOT NULL OR ${OTHER_ADMIN})`).bind(del[1]).run();
    if (tg && !w.meta.changes) return json({ error: "Can't remove the last Admin." }, 400);
    return json({ ok: true });
  }

  return json({ error: "Not found" }, 404);
}
