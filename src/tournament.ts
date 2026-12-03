import { subsByTeam } from "./subs";
import { json, readBody } from "./http";
import { prepareReview, undoReview } from "./review";
import { batchClearingLobbies, bracketView, ensureLobbies, goLive, readLobbies, resetBracket, teamLobbies } from "./series";
import { checkTeamName, teamNames } from "./names";
import { getRatings, loadMms, nameMap, type Rating } from "./sheets";
import type { GroupSeries } from "./bracket";
import { testCleanup } from "./testmode";
import { archiveTournament, currentSeason, nextEventNumber, unarchive } from "./history";
type BestOf = 1 | 3 | 5 | 7;
import { assignKey, bracketName, highestKey, keyLabel, keyOf, offeredKeys, splitKeys, SPLITS, type Split } from "./split";

const RENAME_OK: string[] = ["draft", "signups_open", "signups_closed", "team_review"];

/** Validate a team name (blank → random) that isn't used by another team. */
async function resolveTeamName(db: D1Database, raw: unknown, exceptTeam: number | null): Promise<{ name: string } | { error: string }> {
  const c = checkTeamName(raw);
  if ("error" in c) return c;
  const { results } = await db.prepare("SELECT id, name FROM teams").all<{ id: number; name: string }>();
  const others = results.filter((r) => r.id !== exceptTeam).map((r) => r.name);
  if (c.name === null) return { name: teamNames(1, others)[0] };
  if (others.some((n) => n.toLowerCase() === c.name!.toLowerCase())) return { error: "That team name is taken." };
  return { name: c.name };
}

export const STATUSES = ["draft", "signups_open", "signups_closed", "team_review", "live", "complete", "exported"] as const;
export type Status = (typeof STATUSES)[number];
// Admin moves freely among the first three; signups closed <-> team_review runs/undoes team building.
// There is no check-in: everyone signed up counts as present, and staff remove no-shows.
export const PRE_REVIEW: Status[] = ["draft", "signups_open", "signups_closed"];
// Players can withdraw (or leave a team they were added to) right up until the bracket starts.
const WITHDRAW_OK: Status[] = ["signups_open", "signups_closed", "team_review"];
const LEAVE_OK: Status[] = WITHDRAW_OK;
// Staff can add late players and teams from signups open until the bracket starts.
export const STAFF_ADD_OK: Status[] = WITHDRAW_OK;

export type GameMode = "standard" | "hoops" | "rumble" | "dropshot" | "snowday";
/** Team sizes allowed per game mode. */
export const MODE_SIZES: Record<GameMode, number[]> = { standard: [1, 2, 3], hoops: [2], rumble: [3], dropshot: [3], snowday: [3] };
/** Signup types allowed per team size. 1v1 is always individual ("solo"). */
export const SIZE_SIGNUPS: Record<number, Config["signupType"][]> = { 1: ["solo"], 2: ["solo", "mixed"], 3: ["solo", "team", "mixed"] };

export interface Config {
  gameMode: GameMode;
  teamSize: 1 | 2 | 3;
  /** Brackets split by tier or division at team review ("none" = one bracket). */
  split: Split;
  /** Keys (tiers or divisions) that get a bracket; null = all. Lower levels with no bracket play up. */
  offered: string[] | null;
  description: string;
  startTime: string | null;
  format: "single" | "double" | "groups";
  signupType: "solo" | "team" | "mixed";
  /** Full teams: "direct" = the captain adds teammates (no accepting); "invite" = teammates must accept. */
  teamJoin: "direct" | "invite";
  mmrCap: number | null;
  tier: string | null;
  /** Signups close automatically at this time (default 30 minutes before the start). Staff can still add players after. */
  signupClose: string | null;
  /** Series lengths: early rounds, semifinals (and double-elim upper/lower finals), final, Swiss rounds. */
  bestOf: { default: BestOf; semis: BestOf; final: BestOf; swiss: BestOf };
  /** Groups format: fixed 3 games (all played) or best of 5. */
  groupSeries: GroupSeries;
  /** History: season number and event number within it (defaults: current season, next number). */
  season: number | null;
  eventNumber: number | null;
  /** false = test/practice event: saved to history but excluded from stats. */
  official: boolean;
  /** Dry-run event with made-up players: never archived, never counted. Set when created, can't change. */
  test: boolean;
}

export const DEFAULT_CONFIG: Config = {
  gameMode: "standard", teamSize: 3, split: "none", offered: null,
  description: "", startTime: null, format: "single", signupType: "solo", teamJoin: "direct", mmrCap: null, tier: null,
  signupClose: null,
  bestOf: { default: 5, semis: 5, final: 7, swiss: 3 },
  groupSeries: "fixed3",
  season: null, eventNumber: null, official: true, test: false,
};

export interface TournamentRow {
  name: string; status: Status; config: Config; exported: number; eventId: number | null;
  /** Created by an Events Committee Member: a Head or an Admin approves it before the bracket can start. */
  approval: { needed: boolean; approvedBy: string | null; approvedName: string | null };
  /** The name and settings exactly as stored: an approval is for this version only. */
  stored: { name: string; config: string };
}

/** Who is making a staff request (for rules that depend on the role). */
export interface StaffWho { discordId: string; name: string; role: "admin" | "head" | "member" }

export const AWAITING_APPROVAL = "This event is waiting approval from the Events Committee Head or an RSC Admin.";

/** Short fingerprint of the stored name and settings, so an approval is for the version the approver saw. */
async function eventRev(s: { name: string; config: string }): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s.name + "\u0000" + s.config));
  return [...new Uint8Array(d).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The same settings, whatever the key order (to tell a real change from pressing Save again). */
const canon = (v: unknown): string => Array.isArray(v) ? `[${v.map(canon).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon((v as Record<string, unknown>)[k])).join(",")}}` : JSON.stringify(v ?? null);

export async function getTournament(db: D1Database): Promise<TournamentRow | null> {
  const r = await db.prepare("SELECT name, status, config, exported, event_id, needs_approval, approved_by, approved_name FROM tournament WHERE id = 1").first<{ needs_approval: number; approved_by: string | null; approved_name: string | null; name: string; status: Status; config: string; exported: number; event_id: number | null }>();
  if (!r) return null;
  let cfg: Partial<Config> & { division?: string | null } = {};
  try { cfg = JSON.parse(r.config); } catch { /* defaults */ }
  // Older 1v1 configs had a single division: that's now "split by division, offering only that one".
  if (cfg.division && !cfg.split) { cfg.split = "division"; cfg.offered = [cfg.division]; }
  delete cfg.division;
  // Older configs had a withdrawal deadline and check-in times; both are gone.
  for (const k of ["withdrawDeadline", "checkinOpen", "checkinClose"]) delete (cfg as Record<string, unknown>)[k];
  // Signups close on their own once the close time passes.
  if (r.status === "signups_open" && cfg.signupClose && Date.now() >= Date.parse(cfg.signupClose)) {
    await closeSignups(db);
    r.status = "signups_closed";
  }
  return { name: r.name, status: r.status, exported: r.exported, eventId: r.event_id, approval: { needed: !!r.needs_approval, approvedBy: r.approved_by, approvedName: r.approved_name }, stored: { name: r.name, config: r.config }, config: { ...DEFAULT_CONFIG, ...cfg, bestOf: { ...DEFAULT_CONFIG.bestOf, ...cfg.bestOf } } };
}

/** signups_open → signups_closed. Invites nobody accepted are dropped; the team then shows as short in review. */
export async function closeSignups(db: D1Database) {
  await db.batch([
    db.prepare("UPDATE tournament SET status = 'signups_closed' WHERE id = 1 AND status = 'signups_open'"),
    db.prepare("DELETE FROM team_members WHERE accepted = 0"),
  ]);
}

export async function tierOrder(db: D1Database): Promise<string[]> {
  const s = await db.prepare("SELECT tier_order FROM settings WHERE id = 1").first<{ tier_order: string }>();
  try { return JSON.parse(s?.tier_order ?? "[]"); } catch { return []; }
}

const idx = (list: string[], t: string | null) => (t ? list.findIndex((x) => x.toLowerCase() === t.toLowerCase()) : -1);
export const ts = (v: string | null) => (v ? Date.parse(v) : NaN);

/** Schedules use US Eastern. */
export const TZ = "America/New_York";
function etHourMinute(iso: string): { h: number; m: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { h: Number(p.hour), m: Number(p.minute) };
}


/** Tier rule: player's tier must be the tournament tier or lower. Returns null if OK. */
function tierProblem(order: string[], limitTier: string | null, r: Rating): "misconfigured" | "unknown" | "above" | null {
  if (!limitTier) return null;
  const limit = idx(order, limitTier);
  if (limit < 0) return "misconfigured";
  const mine = idx(order, r.tier);
  if (mine < 0) return "unknown";
  return mine < limit ? "above" : null;
}

/** Where a set of players (one entry: a solo or a whole team) plays in a split event. The team plays at its highest player's level. */
export function entryPlacement(order: string[], cfg: Config, tiers: (string | null)[]): { key: string | null; assigned: string | null } {
  const key = highestKey(cfg.split, order, tiers.map((t) => keyOf(cfg.split, order, t)));
  return { key, assigned: assignKey(cfg.split, order, offeredKeys(cfg.split, order, cfg.offered), key) };
}

/**
 * Check a set of players against the tournament restrictions.
 * `self` is phrased as "you". `withCap` also checks the team total (full teams).
 */
export async function checkPlayers(db: D1Database, cfg: Config, ids: string[], self: string | null, withCap: boolean): Promise<string | null> {
  const [ratings, names, order] = await Promise.all([getRatings(db, ids), nameMap(db), tierOrder(db)]);
  const who = (id: string) => (id === self ? "You" : names.get(id) ?? id);
  for (const id of ids) {
    const r = ratings.get(id)!;
    if (r.mmr === null) return `${who(id)} ${id === self ? "have" : "has"} no MMR on record. Contact an admin.`;
    if (cfg.split !== "none") {
      if (keyOf(cfg.split, order, r.tier) === null) return `${who(id)}: tier couldn't be determined. Contact an admin.`;
      continue;
    }
    const p = tierProblem(order, cfg.tier, r);
    if (p === "misconfigured") return "Tier restriction is misconfigured. Contact an admin.";
    if (p === "unknown") return `${who(id)}: tier couldn't be determined. Contact an admin.`;
    if (p === "above") return `This tournament is limited to ${cfg.tier} and below. ${id === self ? "You're" : who(id) + " is"} ${r.tier}.`;
  }
  if (cfg.split !== "none") {
    const p = entryPlacement(order, cfg, ids.map((id) => ratings.get(id)!.tier));
    if (p.assigned === null) {
      const offered = offeredKeys(cfg.split, order, cfg.offered).map((k) => keyLabel(cfg.split, k)).join(", ");
      const level = keyLabel(cfg.split, p.key!);
      return ids.length > 1
        ? `This event has brackets for ${offered} (and lower players can play up). Your team plays at ${level} level (its highest player), which has no bracket here.`
        : `This event has brackets for ${offered} (and lower players can play up). You're ${level}, which has no bracket here.`;
    }
  }
  if (withCap && cfg.mmrCap !== null && cfg.teamSize > 1) {
    const total = ids.reduce((s, id) => s + (ratings.get(id)!.mmr ?? 0), 0);
    if (total > cfg.mmrCap) return `Team MMR total ${total} is over the cap of ${cfg.mmrCap}.`;
  }
  return null;
}

export function validateConfig(input: Partial<Config>, order: string[]): { cfg: Config } | { error: string } {
  const c: Config = { ...DEFAULT_CONFIG, ...input, bestOf: { ...DEFAULT_CONFIG.bestOf, ...input.bestOf } };
  c.description = String(c.description ?? "").slice(0, 2000);
  if (!["single", "double", "groups"].includes(c.format)) return { error: "Invalid format." };
  if (!(c.gameMode in MODE_SIZES)) return { error: "Invalid game mode." };
  c.teamSize = Number(c.teamSize) as 1 | 2 | 3;
  if (!MODE_SIZES[c.gameMode].includes(c.teamSize)) return { error: `${c.gameMode[0].toUpperCase() + c.gameMode.slice(1)} can't be ${c.teamSize}v${c.teamSize}.` };
  if (!SIZE_SIGNUPS[c.teamSize].includes(c.signupType)) {
    if (c.teamSize === 1) c.signupType = "solo";
    else return { error: `${c.teamSize}v${c.teamSize} allows ${SIZE_SIGNUPS[c.teamSize].join(" or ")} signups.` };
  }
  delete (c as { division?: unknown }).division;
  if (!SPLITS.includes(c.split)) return { error: "Invalid split." };
  if (c.split !== "none") {
    // Each bracket is already level-bound, so the tier limit and MMR cap don't apply.
    c.tier = null;
    c.mmrCap = null;
    const all = splitKeys(c.split, order);
    if (!all.length) return { error: "Ask an Admin to set the tier order (Admin tab) before splitting by tier or division." };
    const offered = offeredKeys(c.split, order, Array.isArray(c.offered) ? c.offered.map(String) : null);
    if (Array.isArray(c.offered) && c.offered.length && !offered.length) return { error: "Pick at least one bracket to offer." };
    c.offered = !Array.isArray(c.offered) || !c.offered.length || offered.length === all.length ? null : offered;
  } else c.offered = null;
  if (c.teamSize === 1) c.mmrCap = null; // 1v1 has no MMR cap
  if (c.teamJoin !== "invite") c.teamJoin = "direct";
  if (c.mmrCap !== null) {
    c.mmrCap = Number(c.mmrCap);
    if (!Number.isInteger(c.mmrCap) || c.mmrCap <= 0 || c.mmrCap > 20000) return { error: "MMR cap must be a positive whole number." };
  }
  if (c.tier) {
    if (idx(order, c.tier) < 0) return { error: "Tier must be one of the tiers in the tier order (admin settings)." };
    c.tier = order[idx(order, c.tier)];
  } else c.tier = null;
  for (const k of ["withdrawDeadline", "checkinOpen", "checkinClose"]) delete (c as unknown as Record<string, unknown>)[k];
  for (const k of ["startTime", "signupClose"] as const) {
    if (c[k] === "" || c[k] === undefined) c[k] = null;
    if (c[k] !== null && Number.isNaN(Date.parse(c[k] as string))) return { error: `Invalid date for ${k}.` };
    if (c[k] !== null) c[k] = new Date(c[k] as string).toISOString();
  }
  if (c.signupClose && c.startTime && ts(c.signupClose) > ts(c.startTime)) return { error: "Signups must close before the start time." };
  // The start time stays within 12:00 PM–11:30 PM ET; signups can close at any time of day.
  if (c.startTime && etHourMinute(c.startTime).h < 12) return { error: "Start time must be between 12:00 PM and 11:30 PM US Eastern." };
  if (c.groupSeries !== "bo5" && c.groupSeries !== "bo3") c.groupSeries = "fixed3";
  c.official = c.official !== false;
  c.test = c.test === true;
  if (c.test) c.official = false;
  for (const k of ["season", "eventNumber"] as const) {
    const v = c[k] === null || c[k] === undefined || (c[k] as unknown) === "" ? null : Number(c[k]);
    if (v !== null && (!Number.isInteger(v) || v < 1 || v > 9999)) return { error: k === "season" ? "Season must be a whole number." : "Event number must be a whole number." };
    c[k] = v;
  }
  for (const k of ["default", "semis", "final", "swiss"] as const) {
    c.bestOf[k] = Number(c.bestOf[k]) as BestOf;
    // Early rounds and Swiss: Bo1, Bo3 or Bo5 (an older saved Bo7 becomes Bo5). Semifinals and final: Bo1 to Bo7.
    if ((k === "default" || k === "swiss") && c.bestOf[k] === 7) c.bestOf[k] = 5;
    if (![1, 3, 5, 7].includes(c.bestOf[k])) return { error: k === "default" || k === "swiss" ? "Early rounds and Swiss rounds must be Bo1, Bo3 or Bo5." : "Series length must be Bo1, Bo3, Bo5 or Bo7." };
  }
  return { cfg: c };
}

const REQUIRED_TO_OPEN: (keyof Config)[] = ["startTime", "signupClose"];

// ---------- read model ----------

interface SignupRow { rscId: string; status: string; checkedIn: number; createdAt: string }
export interface MemberRow { teamId: number; teamName: string; rscId: string; accepted: number; generated: number; bracketId: number | null; addedBy: string | null; removedAt: string | null }
export interface BracketRow { id: number; pos: number; name: string; keys: string[]; format: string | null; status: "review" | "live" | "complete" }

export async function loadState(db: D1Database) {
  const [s, m] = await db.batch([
    db.prepare("SELECT rsc_id AS rscId, status, checked_in AS checkedIn, created_at AS createdAt FROM signups ORDER BY created_at, rowid"),
    db.prepare("SELECT tm.team_id AS teamId, t.name AS teamName, tm.rsc_id AS rscId, tm.accepted, t.generated, t.bracket_id AS bracketId, tm.added_by AS addedBy, t.removed_at AS removedAt FROM team_members tm JOIN teams t ON t.id = tm.team_id ORDER BY t.id, tm.rowid"),
  ]);
  return { signups: s.results as SignupRow[], members: m.results as MemberRow[] };
}

export async function loadBrackets(db: D1Database): Promise<BracketRow[]> {
  const { results } = await db.prepare("SELECT id, pos, name, keys, format, status FROM brackets ORDER BY pos, id").all<Omit<BracketRow, "keys"> & { keys: string }>();
  return results.map((r) => ({ ...r, keys: (() => { try { return JSON.parse(r.keys) as string[]; } catch { return ["all"]; } })() }));
}

/** Problems an admin must resolve before the bracket can start. `brackets` places teams for the level check. */
export async function teamIssues(db: D1Database, cfg: Config, teamIds: number[], members: MemberRow[], signups: SignupRow[], brackets: BracketRow[] = []) {
  const ids = [...new Set([...members.map((m) => m.rscId), ...signups.map((s) => s.rscId)])];
  const [ratings, names, order] = await Promise.all([getRatings(db, ids), nameMap(db), tierOrder(db)]);
  const nm = (id: string) => names.get(id) ?? id;
  const keysAll = splitKeys(cfg.split, order);
  const { results: linkRows } = await db.prepare("SELECT rsc_id FROM links").all<{ rsc_id: string }>();
  const linked = new Set(linkRows.map((r) => r.rsc_id));
  // issues block the bracket from starting; notes are just for the admin.
  const out = new Map<number, { total: number; issues: string[]; notes: string[] }>();
  for (const tid of teamIds) {
    const acc = members.filter((m) => m.teamId === tid && m.accepted);
    const pending = members.filter((m) => m.teamId === tid && !m.accepted);
    const issues: string[] = [];
    const N = cfg.teamSize;
    if (acc.length < N) issues.push(N === 1 ? "Empty" : `Needs ${N} players (has ${acc.length})`);
    if (pending.length) issues.push(`Pending invite: ${pending.map((m) => nm(m.rscId)).join(", ")}`);
    const noMmr = acc.filter((m) => ratings.get(m.rscId)?.mmr == null);
    if (noMmr.length) issues.push(`No MMR: ${noMmr.map((m) => nm(m.rscId)).join(", ")}`);
    if (cfg.split === "none") {
      const above = acc.filter((m) => tierProblem(order, cfg.tier, ratings.get(m.rscId)!) !== null);
      if (above.length) issues.push(`Tier not allowed/unknown: ${above.map((m) => nm(m.rscId)).join(", ")}`);
    } else {
      const unknown = acc.filter((m) => keyOf(cfg.split, order, ratings.get(m.rscId)?.tier ?? null) === null);
      if (unknown.length) issues.push(`Tier unknown: ${unknown.map((m) => nm(m.rscId)).join(", ")}`);
      // Nobody may play below their level: a member above the bracket's top level is flagged.
      const b = brackets.find((x) => x.id === acc[0]?.bracketId);
      const top = b && !b.keys.includes("all") ? keysAll.indexOf(b.keys[0]) : -1;
      if (top >= 0) {
        const above = acc.filter((m) => { const k = keyOf(cfg.split, order, ratings.get(m.rscId)?.tier ?? null); return k !== null && keysAll.indexOf(k) < top; });
        if (above.length) issues.push(`Above this bracket: ${above.map((m) => nm(m.rscId)).join(", ")}`);
      }
    }
    const total = acc.reduce((s, m) => s + (ratings.get(m.rscId)?.mmr ?? 0), 0);
    if (N > 1 && cfg.mmrCap !== null && total > cfg.mmrCap) issues.push(`Total ${total} over cap ${cfg.mmrCap}`);
    const notes: string[] = [];
    const away = acc.filter((m) => !linked.has(m.rscId));
    if (away.length) notes.push(`Hasn't signed in yet: ${away.map((m) => nm(m.rscId)).join(", ")}`);
    out.set(tid, { total, issues, notes });
  }
  return { out, ratings, order };
}

/** Bracket a key plays in (the bracket whose keys include it). */
export const bracketForKey = (brackets: BracketRow[], key: string | null) => (key === null ? null : brackets.find((b) => b.keys.includes(key) || b.keys.includes("all")) ?? null);

async function buildView(db: D1Database, t: TournamentRow, discordId: string | null, isAdmin: boolean) {
  const cfg = t.config;
  const { signups, members } = await loadState(db);
  const brackets = await loadBrackets(db);
  const names = await nameMap(db);
  const nm = (id: string) => names.get(id) ?? id;
  const sMap = new Map(signups.map((s) => [s.rscId, s]));
  const onTeam = new Set(members.filter((m) => m.accepted).map((m) => m.rscId));
  const teamIds = [...new Set(members.map((m) => m.teamId))];
  const split = cfg.split !== "none";

  // Ratings are needed for admins (MMR/issues) and, in a split event, for everyone (who plays where).
  let info: Awaited<ReturnType<typeof teamIssues>> | null = null;
  if (isAdmin || split) { try { info = await teamIssues(db, cfg, teamIds, members, signups, brackets); } catch { /* sheet down */ } }
  const rating = (id: string) => info?.ratings.get(id);
  // Expected bracket level of a solo entry (before or outside teams).
  const placeOf = (ids: string[]) => (split && info ? entryPlacement(info.order, cfg, ids.map((id) => rating(id)?.tier ?? null)) : null);
  const person = (id: string, extra: Record<string, unknown> = {}) => ({
    name: nm(id), ...extra,
    ...(isAdmin ? { rscId: id, mmr: rating(id)?.mmr ?? null, tier: rating(id)?.tier ?? null } : {}),
  });
  const soloPlace = (id: string) => {
    const p = placeOf([id]);
    return p ? { level: p.assigned ? keyLabel(cfg.split, p.assigned) : null, bracketId: bracketForKey(brackets, p.assigned)?.id ?? null } : { level: null, bracketId: brackets.length === 1 ? brackets[0].id : null };
  };

  const subMap = await subsByTeam(db, nm);
  const teams = teamIds.map((tid) => {
    const ms = members.filter((m) => m.teamId === tid);
    const p = placeOf(ms.filter((m) => m.accepted).map((m) => m.rscId));
    return {
      id: tid, name: ms[0].teamName, generated: !!ms[0].generated, bracketId: ms[0].bracketId, ...(ms[0].removedAt ? { removed: true } : {}),
      level: p?.assigned ? keyLabel(cfg.split, p.assigned) : null,
      members: ms.map((m) => person(m.rscId, { pending: !m.accepted, ...(isAdmin && m.addedBy && m.addedBy !== m.rscId ? { addedBy: nm(m.addedBy) } : {}) })),
      ...(subMap.has(tid) ? { subs: subMap.get(tid) } : {}),
      ...(isAdmin && info ? info.out.get(tid) : {}),
    };
  });
  // Solo signups and the waitlist are listed highest tier first. Everyone sees the tier name (never MMR or RSC ID).
  const soloIds = signups.filter((s) => s.status === "signed_up" && !onTeam.has(s.rscId)).map((s) => s.rscId);
  const waitIds = signups.filter((s) => s.status === "waitlist").map((s) => s.rscId);
  let tierOf = (id: string): string | null => rating(id)?.tier ?? null;
  let tierList = info?.order ?? [];
  if (!info && (soloIds.length || waitIds.length)) {
    try {
      const [r, o] = await Promise.all([getRatings(db, [...soloIds, ...waitIds]), tierOrder(db)]);
      tierOf = (id) => r.get(id)?.tier ?? null; tierList = o;
    } catch { /* sheet down: listed without tiers */ }
  }
  const tierRank = (id: string) => { const i = idx(tierList, tierOf(id)); return i < 0 ? tierList.length : i; };
  const byTier = (ids: string[]) => [...ids].sort((a, b) => tierRank(a) - tierRank(b) || nm(a).localeCompare(nm(b)));
  const listed = (ids: string[]) => byTier(ids).map((id) => person(id, { ...soloPlace(id), tier: tierOf(id) }));
  const players = listed(soloIds);
  const waitlist = listed(waitIds);
  const dropped = isAdmin ? signups.filter((s) => s.status === "dropped").map((s) => person(s.rscId)) : undefined;
  const active = signups.filter((s) => s.status === "signed_up");

  let me: Record<string, unknown> | null = null;
  if (discordId) {
    const link = await db.prepare("SELECT rsc_id FROM links WHERE discord_id = ?").bind(discordId).first<{ rsc_id: string }>();
    const rsc = link?.rsc_id ?? null;
    const mine = rsc ? sMap.get(rsc) : undefined;
    const myTeam = rsc ? members.find((m) => m.rscId === rsc && m.accepted) : undefined;
    const now = Date.now();
    const open = t.status === "signups_open" && now < ts(cfg.signupClose);
    let blocked: string | null = null;
    if (!rsc) blocked = "Link your RSC account first.";
    else if (!open) blocked = "Signups are closed.";
    else if (!mine) {
      try { blocked = await checkPlayers(db, cfg, [rsc], rsc, false); }
      catch { blocked = "Player records unavailable. Try again shortly."; }
    }
    const invites = rsc && !mine
      ? members.filter((m) => m.rscId === rsc && !m.accepted).map((m) => ({
          teamId: m.teamId, teamName: m.teamName,
          members: members.filter((x) => x.teamId === m.teamId && x.accepted).map((x) => nm(x.rscId)),
        }))
      : [];
    const myTeamView = myTeam ? teams.find((x) => x.id === myTeam.teamId) : undefined;
    // Direct add: someone else put me on this team. I can leave it (not withdraw it) until the bracket starts.
    const direct = cfg.teamJoin === "direct" && cfg.teamSize > 1;
    const addedBy = myTeam?.addedBy && myTeam.addedBy !== rsc ? myTeam.addedBy : null;
    const solo = rsc && mine && !myTeam ? soloPlace(rsc) : null;
    me = {
      linked: !!rsc,
      rscId: rsc,
      signedUp: !!mine && mine.status === "signed_up",
      status: mine?.status ?? null,
      teamId: myTeam?.teamId ?? null,
      bracketId: myTeam?.bracketId ?? solo?.bracketId ?? null,
      level: myTeamView?.level ?? solo?.level ?? null,
      canRename: !!myTeam && cfg.teamSize > 1 && RENAME_OK.includes(t.status),
      canSignup: cfg.signupType !== "team" && !mine && !blocked,
      canCreateTeam: cfg.signupType !== "solo" && !mine && !blocked,
      signupBlockedReason: mine ? null : blocked,
      invites,
      canInvite: !!myTeam && open && members.filter((m) => m.teamId === myTeam.teamId).length < cfg.teamSize,
      addedBy: addedBy ? nm(addedBy) : null,
      canLeave: !!addedBy && direct && LEAVE_OK.includes(t.status),
      canWithdraw: !!mine && (mine.status === "signed_up" || mine.status === "waitlist") && !(direct && addedBy) && WITHDRAW_OK.includes(t.status),
      // Withdrawing a full team takes the whole team out; a solo on an auto-balanced team takes only themselves out.
      withdrawsTeam: !!myTeam && !myTeam.generated && cfg.teamSize > 1,
    };
  }

  const myTeamId = (me?.teamId as number | null | undefined) ?? null;
  const showBrackets = ["live", "complete", "exported"].includes(t.status);
  // A matchup decided since the last read gets its lobby now. Only for viewers who can see lobbies (staff, or a player
  // on a team), so signed-out and teamless page loads never write. ensureLobbies never throws.
  if (t.status === "live" && (isAdmin || myTeamId !== null)) await ensureLobbies(db);
  // One read for every bracket, and only for those who may see lobbies: staff (any bracket view), or a player on a team while live.
  const lobbyMap = (isAdmin && showBrackets) || (myTeamId !== null && t.status === "live") ? await readLobbies(db) : undefined;
  const bracketList = await Promise.all(brackets.map(async (b) => {
    const bt = teams.filter((x) => x.bracketId === b.id);
    return {
      id: b.id, name: b.name, keys: b.keys, format: b.format, status: b.status, teamCount: bt.length,
      bracket: showBrackets && b.status !== "review" ? await bracketView(db, b.id, myTeamId, isAdmin, lobbyMap) : null,
    };
  }));
  const myBracket = bracketList.find((b) => b.id === (me?.bracketId ?? null));
  // My team's lobbies go only in `me`, which only I receive; the bracket views above never hold them.
  const mineL = me && t.status === "live" ? teamLobbies(myBracket?.bracket?.series ?? [], myTeamId, lobbyMap) : [];
  if (me && myBracket?.bracket?.mine && t.status === "live") {
    const own = mineL.find((l) => l.seriesId === myBracket.bracket!.mine!.seriesId);
    me.series = { ...myBracket.bracket.mine, lobby: own ? { room: own.room, pass: own.pass } : null };
  }
  if (me && t.status === "live") me.lobbies = mineL;

  // What blank season / event number will become when this event is saved (shown to staff as a hint).
  let auto: { season: number | null; eventNumber: number | null } | null = null;
  if (isAdmin && !cfg.test && t.status !== "exported") {
    const season = cfg.season ?? (await currentSeason(db))?.number ?? null;
    auto = { season, eventNumber: cfg.eventNumber ?? (await nextEventNumber(db, season)) };
  }
  return {
    exists: true, name: t.name, status: t.status, config: cfg, eventId: t.eventId, auto,
    // Staff only: whether a Head or an Admin still has to approve this event before the bracket starts.
    // rev: the version shown, sent back with Approve so a Head never approves settings they didn't see.
    ...(isAdmin && t.approval.needed ? { approval: { approved: !!t.approval.approvedBy, by: t.approval.approvedName, rev: await eventRev(t.stored) } } : {}),
    // Levels that get a bracket, high → low (labels), for split events.
    levels: split ? offeredKeys(cfg.split, await tierOrder(db), cfg.offered).map((k) => keyLabel(cfg.split, k)) : null,
    brackets: bracketList,
    // Single-bracket shortcut (most events).
    bracket: bracketList.length === 1 ? bracketList[0].bracket : null,
    signupCount: active.length,
    teams, players, waitlist, dropped, me,
  };
}

// ---------- player endpoints ----------

export async function handleTournamentPublic(req: Request, db: D1Database, discordId: string | null, isAdmin: boolean, path: string): Promise<Response> {
  let t = await getTournament(db);
  if (t?.config.test && !isAdmin) t = null; // test events are staff-only

  if (path === "/api/tournament" && req.method === "GET") {
    if (!t) return json({ exists: false });
    return json(await buildView(db, t, discordId, isAdmin));
  }

  if (!discordId) return json({ error: "Not signed in" }, 401);
  const link = await db.prepare("SELECT rsc_id FROM links WHERE discord_id = ?").bind(discordId).first<{ rsc_id: string }>();
  if (!link) return json({ error: "Link your RSC account first." }, 403);
  const me = link.rsc_id;

  // Search linked players by name or RSC ID (for picking teammates).
  // Direct add: anyone on Contracts. Invites: only players who have signed in. Tier tells same-name players apart.
  if (path === "/api/players/search" && req.method === "GET") {
    const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase();
    if (q.length < 2) return json({ players: [] });
    const direct = t?.config.teamJoin !== "invite";
    try {
      const mms = await loadMms(db);
      const { results } = await db.prepare("SELECT rsc_id FROM links").all<{ rsc_id: string }>();
      const linked = new Set(results.map((r) => r.rsc_id));
      const hits = mms.filter((p) => (direct || linked.has(p.rscId)) && p.rscId !== me && (p.name.toLowerCase().includes(q) || p.rscId.toLowerCase() === q)).slice(0, 30);
      const ratings = await getRatings(db, hits.map((p) => p.rscId));
      const { results: su } = await db.prepare("SELECT rsc_id FROM signups").all<{ rsc_id: string }>();
      const taken = new Set(su.map((r) => r.rsc_id));
      const players = hits.filter((p) => ratings.get(p.rscId)?.mmr != null).slice(0, 10)
        .map((p) => ({ rscId: p.rscId, name: p.name, tier: ratings.get(p.rscId)?.tier ?? null, signedUp: taken.has(p.rscId) }));
      return json({ players, direct });
    } catch { return json({ error: "Player records unavailable." }, 503); }
  }

  if (!t) return json({ error: "No tournament" }, 404);
  const now = Date.now();
  const open = t.status === "signups_open" && now < ts(t.config.signupClose);
  const signedUp = async (id: string) => !!(await db.prepare("SELECT 1 FROM signups WHERE rsc_id = ?").bind(id).first());
  const isLinked = async (id: string) => !!(await db.prepare("SELECT 1 FROM links WHERE rsc_id = ?").bind(id).first());
  const recordsDown = () => json({ error: "Player records unavailable. Try again shortly." }, 503);

  if (path === "/api/tournament/signup" && req.method === "POST") {
    if (t.config.signupType === "team") return json({ error: "This tournament takes full teams. Create a team instead." }, 400);
    if (!open) return json({ error: "Signups are closed." }, 400);
    let err;
    try { err = await checkPlayers(db, t.config, [me], me, false); } catch { return recordsDown(); }
    if (err) return json({ error: err }, 403);
    const r = await db.prepare("INSERT OR IGNORE INTO signups (rsc_id) VALUES (?)").bind(me).run();
    return r.meta.changes ? json({ ok: true }) : json({ error: "You're already signed up." }, 409);
  }

  if (path === "/api/tournament/signup" && req.method === "DELETE") {
    if (!WITHDRAW_OK.includes(t.status)) return json({ error: "The bracket has started. Ask staff if you can't play." }, 400);
    const team = await db.prepare("SELECT tm.team_id, tm.added_by, t.generated FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.rsc_id = ? AND tm.accepted = 1").bind(me).first<{ team_id: number; added_by: string | null; generated: number }>();
    if (team && t.config.teamJoin === "direct" && team.added_by && team.added_by !== me)
      return json({ error: "You were added to this team by a teammate. Use Leave team instead." }, 400);
    if (team?.generated) {
      // Auto-balanced team (team review): only this player leaves. The team shows as short until staff fix it.
      await db.batch([
        db.prepare("DELETE FROM team_members WHERE team_id = ? AND rsc_id = ?").bind(team.team_id, me),
        db.prepare("DELETE FROM signups WHERE rsc_id = ?").bind(me),
        db.prepare("DELETE FROM teams WHERE id = ? AND id NOT IN (SELECT team_id FROM team_members)").bind(team.team_id),
      ]);
    } else if (team) {
      // Any member can withdraw the whole team (with direct add: anyone who wasn't added by someone else).
      await db.batch([
        db.prepare("DELETE FROM signups WHERE rsc_id IN (SELECT rsc_id FROM team_members WHERE team_id = ? AND accepted = 1)").bind(team.team_id),
        db.prepare("DELETE FROM team_members WHERE team_id = ?").bind(team.team_id),
        db.prepare("DELETE FROM teams WHERE id = ?").bind(team.team_id),
      ]);
    } else {
      await db.prepare("DELETE FROM signups WHERE rsc_id = ?").bind(me).run();
    }
    return json({ ok: true });
  }

  // ----- team name (any team member, until the bracket starts; blank = random) -----
  if (path === "/api/tournament/team/name" && req.method === "POST") {
    if (t.config.teamSize === 1) return json({ error: "1v1 entries use your player name." }, 400);
    if (!RENAME_OK.includes(t.status)) return json({ error: "Team names are locked once the bracket starts." }, 400);
    const tm = await db.prepare("SELECT team_id FROM team_members WHERE rsc_id = ? AND accepted = 1").bind(me).first<{ team_id: number }>();
    if (!tm) return json({ error: "You're not on a team." }, 400);
    const r = await resolveTeamName(db, (await readBody<{ name?: string }>(req))?.name, tm.team_id);
    if ("error" in r) return json({ error: r.error }, 400);
    await db.prepare("UPDATE teams SET name = ? WHERE id = ?").bind(r.name, tm.team_id).run();
    return json({ ok: true, name: r.name });
  }

  // ----- leave a team someone else added you to (direct add), until the bracket starts -----
  if (path === "/api/tournament/team/leave" && req.method === "POST") {
    if (!LEAVE_OK.includes(t.status)) return json({ error: "Teams are locked now. Ask staff." }, 400);
    const tm = await db.prepare("SELECT team_id, added_by FROM team_members WHERE rsc_id = ? AND accepted = 1").bind(me).first<{ team_id: number; added_by: string | null }>();
    if (!tm) return json({ error: "You're not on a team." }, 400);
    if (!tm.added_by || tm.added_by === me) return json({ error: "You joined this team yourself. Use Withdraw instead." }, 400);
    await db.batch([
      db.prepare("DELETE FROM team_members WHERE team_id = ? AND rsc_id = ?").bind(tm.team_id, me),
      db.prepare("DELETE FROM signups WHERE rsc_id = ?").bind(me),
      db.prepare("INSERT OR IGNORE INTO team_leaves (team_id, rsc_id) VALUES (?, ?)").bind(tm.team_id, me),
    ]);
    return json({ ok: true });
  }

  // ----- full-team signup -----
  if (path.startsWith("/api/tournament/team") || path.startsWith("/api/tournament/invites/")) {
    if (t.config.signupType === "solo") return json({ error: "This tournament uses solo signups." }, 400);
    if (!open) return json({ error: "Signups are closed." }, 400);
  }

  if (path === "/api/tournament/team" && req.method === "POST") {
    const body = await readBody<{ name?: string; members?: string[] }>(req);
    const mates = [...new Set((body?.members ?? []).map((x) => String(x).trim()))];
    const nr = await resolveTeamName(db, body?.name, null);
    if ("error" in nr) return json({ error: nr.error }, nr.error.includes("taken") ? 409 : 400);
    const name = nr.name;
    const need = t.config.teamSize - 1;
    if (mates.length !== need || mates.includes(me)) return json({ error: need === 1 ? "Pick a teammate." : `Pick ${need} different teammates.` }, 400);
    if (await signedUp(me)) return json({ error: "You're already signed up." }, 409);
    const direct = t.config.teamJoin === "direct";
    const names = await nameMap(db).catch(() => new Map<string, string>());
    for (const m of mates) {
      const who = names.get(m) ?? m;
      if (!direct && !(await isLinked(m))) return json({ error: `${who} hasn't linked their account yet. They need to sign in once first.` }, 400);
      if (await signedUp(m)) return json({ error: `${who} is already signed up (solo or on another team).` }, 409);
    }
    let err;
    try { err = await checkPlayers(db, t.config, [me, ...mates], me, true); } catch { return recordsDown(); }
    if (err) return json({ error: err }, 403);

    const ins = await db.prepare("INSERT OR IGNORE INTO signups (rsc_id, checked_in) VALUES (?, 1)").bind(me).run();
    if (!ins.meta.changes) return json({ error: "You're already signed up." }, 409);
    const team = await db.prepare("INSERT INTO teams (name) VALUES (?) RETURNING id").bind(name).first<{ id: number }>();
    await db.batch([
      db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted) VALUES (?, ?, 1)").bind(team!.id, me),
      ...(direct
        // Direct add: teammates are on the team straight away (and signed up), marked as added by the captain.
        ? mates.flatMap((m) => [
            db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted, added_by) VALUES (?, ?, 1, ?)").bind(team!.id, m, me),
            db.prepare("INSERT INTO signups (rsc_id, checked_in) VALUES (?, 1)").bind(m),
            db.prepare("DELETE FROM team_members WHERE rsc_id = ? AND accepted = 0").bind(m),
          ])
        : mates.map((m) => db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted) VALUES (?, ?, 0)").bind(team!.id, m))),
    ]);
    return json({ ok: true, teamId: team!.id, direct });
  }

  if (path === "/api/tournament/team/invite" && req.method === "POST") {
    const body = await readBody<{ rscId?: string }>(req);
    const target = String(body?.rscId ?? "").trim();
    const mt = await db.prepare("SELECT team_id FROM team_members WHERE rsc_id = ? AND accepted = 1").bind(me).first<{ team_id: number }>();
    if (!mt) return json({ error: "You're not on a team." }, 400);
    const { results: rows } = await db.prepare("SELECT rsc_id FROM team_members WHERE team_id = ?").bind(mt.team_id).all<{ rsc_id: string }>();
    if (rows.length >= t.config.teamSize) return json({ error: "Your team is full." }, 400);
    if (rows.some((r) => r.rsc_id === target)) return json({ error: "Already on your team or invited." }, 409);
    const direct = t.config.teamJoin === "direct";
    if (!direct && !(await isLinked(target))) return json({ error: "That player hasn't linked their account yet." }, 400);
    if (await signedUp(target)) return json({ error: "That player is already signed up (solo or on another team)." }, 409);
    if (direct && (await db.prepare("SELECT 1 FROM team_leaves WHERE team_id = ? AND rsc_id = ?").bind(mt.team_id, target).first()))
      return json({ error: "That player left your team, so they can't be added back." }, 403);
    let err;
    try { err = await checkPlayers(db, t.config, [...rows.map((r) => r.rsc_id), target], me, true); } catch { return recordsDown(); }
    if (err) return json({ error: err }, 403);
    if (direct) {
      await db.batch([
        db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted, added_by) VALUES (?, ?, 1, ?)").bind(mt.team_id, target, me),
        db.prepare("INSERT INTO signups (rsc_id, checked_in) VALUES (?, 1)").bind(target),
      ]);
      return json({ ok: true, direct });
    }
    await db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted) VALUES (?, ?, 0)").bind(mt.team_id, target).run();
    return json({ ok: true });
  }

  const inv = path.match(/^\/api\/tournament\/invites\/(\d+)\/(accept|decline)$/);
  if (inv && req.method === "POST") {
    const teamId = Number(inv[1]);
    const pending = await db.prepare("SELECT 1 FROM team_members WHERE team_id = ? AND rsc_id = ? AND accepted = 0").bind(teamId, me).first();
    if (!pending) return json({ error: "Invite not found." }, 404);
    if (inv[2] === "decline") {
      await db.prepare("DELETE FROM team_members WHERE team_id = ? AND rsc_id = ? AND accepted = 0").bind(teamId, me).run();
      return json({ ok: true });
    }
    if (await signedUp(me)) return json({ error: "You're already signed up." }, 409);
    const { results: rows } = await db.prepare("SELECT rsc_id FROM team_members WHERE team_id = ?").bind(teamId).all<{ rsc_id: string }>();
    let err;
    // Re-check against latest sheet data with everyone currently on/invited to the team.
    try { err = await checkPlayers(db, t.config, rows.map((r) => r.rsc_id), me, true); } catch { return recordsDown(); }
    if (err) return json({ error: err }, 403);
    const ins = await db.prepare("INSERT OR IGNORE INTO signups (rsc_id) VALUES (?)").bind(me).run();
    if (!ins.meta.changes) return json({ error: "You're already signed up." }, 409);
    await db.batch([
      db.prepare("UPDATE team_members SET accepted = 1 WHERE team_id = ? AND rsc_id = ?").bind(teamId, me),
      db.prepare("DELETE FROM team_members WHERE rsc_id = ? AND accepted = 0").bind(me), // other invites
    ]);
    return json({ ok: true });
  }

  return json({ error: "Not found" }, 404);
}

// ---------- admin endpoints ----------

/** Caller has already verified admin. Returns null if path isn't ours. */
export async function handleTournamentAdmin(req: Request, db: D1Database, path: string, who: StaffWho): Promise<Response | null> {
  // Admin rename (any time; same rules, blank = random).
  const rn = path.match(/^\/api\/admin\/teams\/(\d+)\/name$/);
  if (rn && req.method === "POST") {
    const tid = Number(rn[1]);
    if (!(await db.prepare("SELECT 1 FROM teams WHERE id = ?").bind(tid).first())) return json({ error: "Team not found." }, 404);
    const r = await resolveTeamName(db, (await readBody<{ name?: string }>(req))?.name, tid);
    if ("error" in r) return json({ error: r.error }, 400);
    await db.prepare("UPDATE teams SET name = ? WHERE id = ?").bind(r.name, tid).run();
    return json({ ok: true, name: r.name });
  }
  if (path === "/api/admin/tournament" && req.method === "POST") {
    if (await getTournament(db)) return json({ error: "A tournament already exists. Only one at a time." }, 409);
    const body = await readBody<{ name?: string; test?: boolean }>(req);
    const name = String(body?.name ?? "").trim().slice(0, 100);
    if (!name) return json({ error: "Name is required." }, 400);
    // Season and event number stay blank = automatic: worked out when the event is saved to history, so they never go stale.
    const cfg = body?.test === true ? { ...DEFAULT_CONFIG, test: true, official: false } : { ...DEFAULT_CONFIG };
    const needsApproval = who.role === "member" && !cfg.test; // test events never count, so they need no approval
    await batchClearingLobbies(db, [ // a new event: room numbers start again at RSC100
      db.prepare("INSERT INTO tournament (id, name, status, config, created_by, needs_approval) VALUES (1, ?, 'draft', ?, ?, ?)").bind(name, JSON.stringify(cfg), who.discordId, needsApproval ? 1 : 0),
    ]);
    return json({ ok: true, ...(needsApproval ? { note: "A Committee Head or an Admin has to approve this event before the bracket can start." } : {}) });
  }

  if (path === "/api/admin/tournament" && req.method === "PUT") {
    const t = await getTournament(db);
    if (!t) return json({ error: "No tournament" }, 404);
    if (!PRE_REVIEW.includes(t.status)) return json({ error: "Config is locked once team review starts." }, 400);
    const body = await readBody<{ name?: string; config?: Partial<Config> }>(req);
    if (!body) return json({ error: "Invalid JSON" }, 400);
    const v = validateConfig({ ...t.config, ...body.config }, await tierOrder(db));
    if ("error" in v) return json({ error: v.error }, 400);
    v.cfg.test = t.config.test; // fixed at creation
    if (v.cfg.test) v.cfg.official = false;
    if ((v.cfg.signupType !== t.config.signupType || v.cfg.teamSize !== t.config.teamSize || v.cfg.teamJoin !== t.config.teamJoin) && (await db.prepare("SELECT 1 FROM signups LIMIT 1").first()))
      return json({ error: "Can't change team size, signup type or how teammates join after players have signed up." }, 400);
    const name = body.name !== undefined ? String(body.name).trim().slice(0, 100) : t.name;
    if (!name) return json({ error: "Name is required." }, 400);
    // A member really changing the name or settings of an event that needs approval: any approval is cancelled in the
    // same write, so one given a moment earlier (for the old settings) can't carry over. Saving unchanged keeps it.
    const cur = validateConfig(t.config, await tierOrder(db));
    const changed = name !== t.name || "error" in cur || canon({ ...cur.cfg, test: t.config.test, official: t.config.official }) !== canon(v.cfg);
    const unapprove = who.role === "member" && t.approval.needed && changed;
    await db.prepare(`UPDATE tournament SET name = ?, config = ?${unapprove ? ", approved_by = NULL, approved_name = NULL, approved_at = NULL" : ""} WHERE id = 1`).bind(name, JSON.stringify(v.cfg)).run();
    return json({ ok: true, ...(unapprove && t.approval.approvedBy ? { note: "Saved. The event now needs approving again before the bracket can start." } : {}) });
  }

  // A Head or an Admin approves an event a committee member created (members are refused before this, in handleAdmin).
  if (path === "/api/admin/tournament/approve" && req.method === "POST") {
    const t = await getTournament(db);
    if (!t) return json({ error: "No tournament" }, 404);
    if (who.role === "member") return json({ error: "Only an Events Committee Head or an Admin can approve an event." }, 403);
    if (!t.approval.needed) return json({ error: "This event doesn't need approval." }, 400);
    if (t.approval.approvedBy) return json({ error: `Already approved by ${t.approval.approvedName ?? "staff"}.` }, 400);
    if (["live", "complete", "exported"].includes(t.status)) return json({ error: "The bracket has already started." }, 400);
    // Only the version the approver was shown: refused if the name or settings changed since their page loaded.
    const seen = (await readBody<{ rev?: string }>(req))?.rev;
    const changedMsg = "The event changed since your page loaded. Check the new details, then approve again.";
    if (!seen || seen !== (await eventRev(t.stored))) return json({ error: changedMsg }, 409);
    // The same check inside the write, so a change (or another approval) landing in between can't slip through.
    const res = await db.prepare("UPDATE tournament SET approved_by = ?, approved_name = ?, approved_at = datetime('now') WHERE id = 1 AND needs_approval = 1 AND approved_by IS NULL AND name = ? AND config = ?")
      .bind(who.discordId, who.name, t.stored.name, t.stored.config).run();
    if (!res.meta.changes) return json({ error: "The event changed or was approved by someone else just now. Refresh and check it." }, 409);
    return json({ ok: true });
  }

  if (path === "/api/admin/tournament/status" && req.method === "POST") {
    const t = await getTournament(db);
    if (!t) return json({ error: "No tournament" }, 404);
    const body = await readBody<{ status?: Status; format?: string; formats?: Record<string, string>; confirmName?: string }>(req);
    const next = body?.status;
    if (!next || next === t.status) return json({ error: "Pick a different status." }, 400);

    if (t.status === "live" || t.status === "complete") {
      if (next !== "team_review") return json({ error: "From the bracket you can only go back to team review (this deletes all results)." }, 400);
      if (t.status === "complete" && !t.config.test && String(body?.confirmName ?? "").trim() !== t.name.trim()) return json({ error: "Type the tournament name to confirm. This deletes all results and the saved history." }, 400);
      await resetBracket(db);
      await unarchive(db);
    } else if (next === "team_review") {
      if (t.status !== "signups_closed" && t.status !== "signups_open") return json({ error: "Team review starts once signups are open or closed." }, 400);
      try { await prepareReview(db, t); } catch { return json({ error: "Player records unavailable. Try again shortly." }, 503); }
      if (t.status === "signups_open") await closeSignups(db);
    } else if (next === "live") {
      if (t.status !== "team_review") return json({ error: "The bracket starts from team review." }, 400);
      // Created by a committee member: a Head or an Admin must approve it first. Their own Start counts as approving.
      if (t.approval.needed && !t.approval.approvedBy && who.role === "member") return json({ error: AWAITING_APPROVAL }, 403);
      // Formats per bracket: { formats: { [bracketId]: "single" | "double" | "groups" } }. `format` sets all (single-bracket shorthand).
      const formats: Record<string, string> = { ...(body?.formats ?? {}) };
      let err;
      try { err = await goLive(db, t, formats, body?.format ?? "single"); } catch { return json({ error: "Player records unavailable. Try again shortly." }, 503); }
      if (err) return json({ error: err }, 400);
      if (t.approval.needed && !t.approval.approvedBy)
        await db.prepare("UPDATE tournament SET approved_by = ?, approved_name = ?, approved_at = datetime('now') WHERE id = 1 AND approved_by IS NULL").bind(who.discordId, who.name).run();
    } else if (t.status === "team_review") {
      if (next !== "signups_closed") return json({ error: "From team review: start the bracket, or go back to signups closed." }, 400);
      await undoReview(db, t);
    } else {
      if (!PRE_REVIEW.includes(next) || !PRE_REVIEW.includes(t.status)) return json({ error: "That status change isn't available yet." }, 400);
      if (next !== "draft") {
        const missing: string[] = t.config.test ? [] : REQUIRED_TO_OPEN.filter((k) => !t.config[k]);
        if (missing.length) return json({ error: `Set these first: ${missing.map((k) => ({ startTime: "start time", signupClose: "signups close" })[k as string] ?? k).join(", ")}.` }, 400);
      }
      if (next === "signups_open" && t.config.signupClose && Date.now() >= ts(t.config.signupClose))
        return json({ error: "The signups close time has passed. Set a later one in Setup first." }, 400);
      if (next === "signups_closed") { await closeSignups(db); return json({ ok: true }); }
    }
    await db.prepare("UPDATE tournament SET status = ? WHERE id = 1").bind(next).run();
    return json({ ok: true });
  }

  if (path === "/api/admin/tournament" && req.method === "DELETE") {
    const t = await getTournament(db);
    if (!t) return json({ error: "No tournament" }, 404);
    // Drafts hold no data. A finished tournament is already saved to history, so clearing it loses nothing.
    if (t.config.test) { /* test events hold nothing worth keeping: clear from any stage */ }
    else if (t.status === "complete") {
      const ev = await archiveTournament(db);
      if (!ev) return json({ error: "Couldn't save this tournament to history." }, 500);
    } else if (t.status !== "draft") return json({ error: "Only drafts and finished tournaments can be cleared." }, 400);
    await batchClearingLobbies(db, [
      db.prepare("DELETE FROM reports"), db.prepare("DELETE FROM series"),
      db.prepare("DELETE FROM team_members"), db.prepare("DELETE FROM teams"), db.prepare("DELETE FROM team_leaves"), db.prepare("DELETE FROM team_subs"),
      db.prepare("DELETE FROM signups"), db.prepare("DELETE FROM brackets"), db.prepare("DELETE FROM tournament WHERE id = 1"),
      ...(t.config.test ? testCleanup(db) : []),
    ]);
    return json({ ok: true });
  }

  // ----- staff: add a late player or team (any time before the bracket starts, even after signups close) -----
  if ((path === "/api/admin/tournament/signups" || path === "/api/admin/tournament/teams") && req.method === "POST") {
    const t = await getTournament(db);
    if (!t) return json({ error: "No tournament" }, 404);
    if (!STAFF_ADD_OK.includes(t.status)) return json({ error: t.status === "draft" ? "Open signups first." : "The bracket has started. Use sub instead." }, 400);
    const body = await readBody<{ rscId?: string; name?: string; members?: string[] }>(req);
    const ids = path.endsWith("/signups") ? [String(body?.rscId ?? "")] : (body?.members ?? []).map(String);
    const want = [...new Set(ids.map((x) => x.trim().toUpperCase()).filter(Boolean))];
    const team = path.endsWith("/teams");
    if (team && t.config.signupType === "solo") return json({ error: "This event takes solo signups only." }, 400);
    if (!team && t.config.signupType === "team") return json({ error: "This event takes full teams only. Add a team instead." }, 400);
    if (team ? want.length !== t.config.teamSize : want.length !== 1) return json({ error: team ? `Enter ${t.config.teamSize} different RSC IDs.` : "Enter an RSC ID." }, 400);
    const { results: taken } = await db.prepare(`SELECT rsc_id FROM signups WHERE rsc_id IN (${want.map(() => "?").join(",")})`).bind(...want).all<{ rsc_id: string }>();
    const names = await nameMap(db).catch(() => new Map<string, string>());
    if (taken.length) return json({ error: `${taken.map((x) => names.get(x.rsc_id) ?? x.rsc_id).join(", ")} ${taken.length === 1 ? "is" : "are"} already in this event.` }, 409);
    const unknown = names.size ? want.filter((id) => !names.has(id)) : [];
    if (unknown.length) return json({ error: `Not found in Contracts: ${unknown.join(", ")}.` }, 400);
    let err;
    try { err = await checkPlayers(db, t.config, want, null, team); } catch { return json({ error: "Player records unavailable. Try again shortly." }, 503); }
    if (err) return json({ error: err }, 403);
    if (!team) {
      await db.batch([
        db.prepare("INSERT INTO signups (rsc_id, status, checked_in) VALUES (?, 'signed_up', 1)").bind(want[0]),
        db.prepare("DELETE FROM team_members WHERE rsc_id = ? AND accepted = 0").bind(want[0]),
      ]);
      return json({ ok: true, name: names.get(want[0]) ?? want[0], review: t.status === "team_review" });
    }
    const nr = await resolveTeamName(db, body?.name, null);
    if ("error" in nr) return json({ error: nr.error }, 400);
    // In team review the team goes straight into the bracket for its level.
    let bracketId: number | null = null;
    if (t.status === "team_review") {
      const brackets = await loadBrackets(db);
      const ratings = await getRatings(db, want).catch(() => null);
      const order = await tierOrder(db);
      const key = ratings ? entryPlacement(order, t.config, want.map((id) => ratings.get(id)?.tier ?? null)).assigned : null;
      bracketId = (bracketForKey(brackets, key) ?? brackets[0])?.id ?? null;
    }
    const id = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS n FROM teams").first<{ n: number }>())!.n;
    await db.batch([
      db.prepare("INSERT INTO teams (id, name, generated, bracket_id) VALUES (?, ?, 0, ?)").bind(id, nr.name, bracketId),
      ...want.flatMap((m) => [
        db.prepare("DELETE FROM team_members WHERE rsc_id = ? AND accepted = 0").bind(m),
        db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted) VALUES (?, ?, 1)").bind(id, m),
        db.prepare("INSERT INTO signups (rsc_id, status, checked_in) VALUES (?, 'signed_up', 1)").bind(m),
      ]),
    ]);
    return json({ ok: true, name: nr.name, teamId: id });
  }

  // ----- staff: remove a whole team before team review (no-show, unresponsive) -----
  const rt = path.match(/^\/api\/admin\/tournament\/teams\/(\d+)$/);
  if (rt && req.method === "DELETE") {
    const t = await getTournament(db);
    if (t && !PRE_REVIEW.includes(t.status)) return json({ error: t.status === "team_review" ? "Use drop team in team review." : "The bracket has started. Use Remove team on the Teams list." }, 400);
    const tid = Number(rt[1]);
    if (!(await db.prepare("SELECT 1 FROM teams WHERE id = ?").bind(tid).first())) return json({ error: "Team not found." }, 404);
    await db.batch([
      db.prepare("DELETE FROM signups WHERE rsc_id IN (SELECT rsc_id FROM team_members WHERE team_id = ? AND accepted = 1)").bind(tid),
      db.prepare("DELETE FROM team_members WHERE team_id = ?").bind(tid),
      db.prepare("DELETE FROM teams WHERE id = ?").bind(tid),
    ]);
    return json({ ok: true });
  }

  const del = path.match(/^\/api\/admin\/tournament\/signups\/([A-Za-z0-9]+)$/);
  if (del && req.method === "DELETE") {
    const t = await getTournament(db);
    if (t && !PRE_REVIEW.includes(t.status)) return json({ error: "Use team review controls at this stage." }, 400);
    // Removing a full-team member drops them from the team; the team then shows as incomplete.
    await db.batch([
      db.prepare("DELETE FROM team_members WHERE rsc_id = ?").bind(del[1]),
      db.prepare("DELETE FROM signups WHERE rsc_id = ?").bind(del[1]),
      db.prepare("DELETE FROM teams WHERE id NOT IN (SELECT team_id FROM team_members)"),
    ]);
    return json({ ok: true });
  }
  return null;
}
