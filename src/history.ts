// Permanent history: archiving finished tournaments, public stats (leaderboards, player and event pages),
// and admin management (seasons, points, archived events).
import { json, readBody } from "./http";
import { buildXlsx, type Cell, type Sheet } from "./xlsx";
import { DEFAULT_POINTS, placements, pointsFor, type PlacementSeries, type PointsConfig } from "./placement";
import { bracketView } from "./series";
import { divisionOf } from "./split";
import { getTournament, loadBrackets, tierOrder } from "./tournament";

// ---------- archive ----------

interface RawSeries {
  id: number; round: number; bracket: string; team_a: number | null; team_b: number | null; winner: number | null;
  status: string; next_win: number | null; next_lose: number | null; score_a: number | null; score_b: number | null;
  best_of: number; forfeit: string | null;
}

export async function currentSeason(db: D1Database) {
  return db.prepare("SELECT id, number, name FROM seasons ORDER BY current DESC, number DESC LIMIT 1").first<{ id: number; number: number; name: string }>();
}

/** Next event number in a season (archived events + 1). */
export async function nextEventNumber(db: D1Database, seasonNumber: number | null): Promise<number> {
  const r = await db.prepare("SELECT COALESCE(MAX(e.number), 0) AS n FROM events e JOIN seasons s ON s.id = e.season_id WHERE s.number = ? AND e.official = 1").bind(seasonNumber).first<{ n: number }>();
  return (r?.n ?? 0) + 1;
}

/**
 * Write the finished tournament into history (or rewrite it, keeping its id, if it was archived before).
 * Uses the name/tier/MMR snapshots taken when the bracket started.
 */
export async function archiveTournament(db: D1Database): Promise<number | null> {
  const t = await getTournament(db);
  if (!t || t.status !== "complete" || t.config.test) return null; // test events never reach history
  const prev = (await db.prepare("SELECT event_id FROM tournament WHERE id = 1").first<{ event_id: number | null }>())?.event_id ?? null;
  const [brackets, order] = await Promise.all([loadBrackets(db), tierOrder(db)]);
  const [tr, mr, sr] = await db.batch([
    db.prepare("SELECT id, name, seed, bracket_id FROM teams"),
    db.prepare("SELECT team_id, rsc_id, snap_name, snap_tier, snap_mmr FROM team_members WHERE accepted = 1 ORDER BY rowid"),
    db.prepare("SELECT team_id, out_rsc, out_name, out_tier, out_mmr, in_rsc, played FROM team_subs ORDER BY id"),
  ]);
  const teams = tr.results as { id: number; name: string; seed: number | null; bracket_id: number | null }[];
  type Member = { team_id: number; rsc_id: string; snap_name: string | null; snap_tier: string | null; snap_mmr: number | null; sub: "in" | "out" | null };
  const members: Member[] = (mr.results as Omit<Member, "sub">[]).map((m) => ({ ...m, sub: null }));
  // Substitutions: the sub is marked "in"; a player who was swapped out is kept (marked "out") only if the team had
  // already finished a series with them, so a no-show replaced before the first match gets no credit.
  const subs = sr.results as { team_id: number; out_rsc: string; out_name: string | null; out_tier: string | null; out_mmr: number | null; in_rsc: string; played: number }[];
  for (const m of members) if (subs.some((x) => x.team_id === m.team_id && x.in_rsc === m.rsc_id)) m.sub = "in";
  for (const x of subs) {
    if (x.played === 0 || members.some((m) => m.team_id === x.team_id && m.rsc_id === x.out_rsc)) continue;
    members.push({ team_id: x.team_id, rsc_id: x.out_rsc, snap_name: x.out_name, snap_tier: x.out_tier, snap_mmr: x.out_mmr, sub: "out" });
  }

  // A rewrite keeps the season/number/name an admin may have edited on the archived copy.
  const old = prev ? await db.prepare("SELECT e.name, e.number, e.official, s.id AS sid, s.number AS snum FROM events e LEFT JOIN seasons s ON s.id = e.season_id WHERE e.id = ?").bind(prev).first<{ name: string; number: number | null; official: number; sid: number | null; snum: number | null }>() : null;
  const season = old?.sid != null ? { id: old.sid, number: old.snum! }
    : t.config.season != null ? await db.prepare("SELECT id, number FROM seasons WHERE number = ?").bind(t.config.season).first<{ id: number; number: number }>() : null;
  const seasonRow = season ?? (await currentSeason(db));
  // Unofficial events don't take an event number.
  const official = old ? old.official : t.config.official === false ? 0 : 1;
  const number = old ? old.number : !official ? null : t.config.eventNumber ?? (await nextEventNumber(db, seasonRow?.number ?? null));
  const eventName = old?.name ?? t.name;

  const max = async (table: string) => (await db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM ${table}`).first<{ m: number }>())!.m;
  const eventId = prev ?? (await max("events")) + 1;
  let bId = await max("event_brackets"), eId = await max("entries"), rId = await max("results");

  // Keep admin-edited bracket weights across a rewrite.
  const oldWeights = new Map(((await db.prepare("SELECT pos, weight FROM event_brackets WHERE event_id = ?").bind(eventId).all<{ pos: number; weight: number }>()).results).map((w) => [w.pos, w.weight]));

  const stmts: D1PreparedStatement[] = [
    db.prepare("DELETE FROM results WHERE event_id = ?").bind(eventId),
    db.prepare("DELETE FROM entry_members WHERE entry_id IN (SELECT id FROM entries WHERE event_id = ?)").bind(eventId),
    db.prepare("DELETE FROM entries WHERE event_id = ?").bind(eventId),
    db.prepare("DELETE FROM event_brackets WHERE event_id = ?").bind(eventId),
    db.prepare("DELETE FROM events WHERE id = ?").bind(eventId),
    db.prepare("INSERT INTO events (id, season_id, number, name, game_mode, team_size, signup_type, split, started_at, team_count, config, official) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(eventId, seasonRow?.id ?? null, number, eventName, t.config.gameMode, t.config.teamSize, t.config.signupType, t.config.split, t.config.startTime, teams.filter((x) => x.bracket_id !== null).length, JSON.stringify(t.config), official),
  ];

  for (const b of brackets) {
    const bTeams = teams.filter((x) => x.bracket_id === b.id);
    if (!bTeams.length) continue;
    const raw = (await db.prepare("SELECT * FROM series WHERE bracket_id = ?").bind(b.id).all<RawSeries>()).results;
    const view = await bracketView(db, b.id, null);
    const names = new Map((view?.series ?? []).map((s) => [s.id, s.roundName]));
    // Teams that didn't reach the playoff, best first, as tied groups.
    const stage: number[][] = [];
    if (view?.groups) {
      const depth = Math.max(...view.groups.map((g) => g.table.length));
      for (let p = 2; p < depth; p++) stage.push(view.groups.map((g) => g.table[p]?.id).filter((x): x is number => x !== undefined));
    }
    if (view?.swiss) {
      let last = "";
      for (const r of view.swiss.table.filter((x) => x.status !== "advanced")) {
        const k = `${r.w}-${r.l}`;
        if (k !== last) stage.push([]);
        stage[stage.length - 1].push(r.id);
        last = k;
      }
    }
    stage.push(bTeams.map((x) => x.id)); // anyone left (shouldn't happen) ties last
    const ps: PlacementSeries[] = raw.map((s) => ({ bracket: s.bracket, round: s.round, teamA: s.team_a, teamB: s.team_b, winner: s.winner, status: s.status, nextWin: s.next_win, nextLose: s.next_lose }));
    const place = placements(ps, stage);
    if (!place) continue;

    const bracketRow = ++bId;
    stmts.push(db.prepare("INSERT INTO event_brackets (id, event_id, pos, name, keys, format, team_count, weight) VALUES (?,?,?,?,?,?,?,?)")
      .bind(bracketRow, eventId, b.pos, b.name, JSON.stringify(b.keys), b.format ?? "single", bTeams.length, oldWeights.get(b.pos) ?? 1));

    const played = raw.filter((s) => s.status === "complete" && s.team_a !== null && s.team_b !== null && s.winner !== null);
    const entryOf = new Map<number, number>();
    for (const team of bTeams) {
      const mine = played.filter((s) => s.team_a === team.id || s.team_b === team.id);
      const won = mine.filter((s) => s.winner === team.id).length;
      let gw = 0, gl = 0;
      for (const s of mine) {
        const [us, them] = s.team_a === team.id ? [s.score_a, s.score_b] : [s.score_b, s.score_a];
        gw += us ?? 0; gl += them ?? 0;
      }
      const p = place.get(team.id)!;
      const id = ++eId;
      entryOf.set(team.id, id);
      stmts.push(db.prepare("INSERT INTO entries (id, event_id, bracket_id, team_name, seed, placement, place_label, series_won, series_lost, games_won, games_lost) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id, eventId, bracketRow, team.name, team.seed, p.place, p.label, won, mine.length - won, gw, gl));
      for (const m of members.filter((x) => x.team_id === team.id)) {
        const lb = lbTier(t.config.split, b.keys, order, m.snap_tier);
        stmts.push(db.prepare("INSERT INTO entry_members (entry_id, rsc_id, name, tier, mmr, lb_tier, division, sub) VALUES (?,?,?,?,?,?,?,?)")
          .bind(id, m.rsc_id, m.snap_name ?? m.rsc_id, m.snap_tier, m.snap_mmr, lb, divisionOf(order, lb), m.sub));
      }
    }
    for (const s of played) {
      const a = entryOf.get(s.team_a!), c = entryOf.get(s.team_b!), w = entryOf.get(s.winner!);
      if (!a || !c || !w) continue;
      stmts.push(db.prepare("INSERT INTO results (id, event_id, bracket_id, stage, round, round_name, entry_a, entry_b, best_of, score_a, score_b, winner_entry, forfeit) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(++rId, eventId, bracketRow, s.bracket, s.round, names.get(s.id) ?? `Round ${s.round}`, a, c, s.best_of, s.score_a, s.score_b, w, s.forfeit));
    }
  }
  stmts.push(db.prepare("UPDATE tournament SET event_id = ? WHERE id = 1").bind(eventId));
  await db.batch(stmts);
  return eventId;
}

/** The tier a result counts toward: a single-tier bracket counts as that tier (players who played up included); otherwise the player's own tier. */
export function lbTier(split: string, keys: string[], order: string[], tier: string | null): string | null {
  if (split === "tier" && keys.length === 1) return keys[0];
  if (split === "tier" && tier && !keys.some((k) => k.toLowerCase() === tier.toLowerCase())) return keys[keys.length - 1]; // played up into a merged bracket
  const i = tier ? order.findIndex((x) => x.toLowerCase() === tier.toLowerCase()) : -1;
  return i < 0 ? tier : order[i];
}

/** Remove the live tournament's archived copy (results were cleared, or it went back to team review). */
export async function unarchive(db: D1Database) {
  const r = await db.prepare("SELECT event_id FROM tournament WHERE id = 1").first<{ event_id: number | null }>();
  if (!r?.event_id) return;
  await deleteEvent(db, r.event_id);
  await db.prepare("UPDATE tournament SET event_id = NULL WHERE id = 1").run();
}

async function deleteEvent(db: D1Database, id: number) {
  await db.batch([
    db.prepare("DELETE FROM results WHERE event_id = ?").bind(id),
    db.prepare("DELETE FROM entry_members WHERE entry_id IN (SELECT id FROM entries WHERE event_id = ?)").bind(id),
    db.prepare("DELETE FROM entries WHERE event_id = ?").bind(id),
    db.prepare("DELETE FROM event_brackets WHERE event_id = ?").bind(id),
    db.prepare("DELETE FROM events WHERE id = ?").bind(id),
  ]);
}

/** Called after any result change: archive when complete, remove the archive when it no longer is. */
export async function syncArchive(db: D1Database) {
  const t = await db.prepare("SELECT status FROM tournament WHERE id = 1").first<{ status: string }>();
  if (t?.status === "complete") await archiveTournament(db);
  else await unarchive(db);
}

// ---------- stats ----------

export async function getPoints(db: D1Database): Promise<PointsConfig> {
  return (await db.prepare("SELECT first, second, top4, top8, played, series_win FROM points_config WHERE id = 1").first<PointsConfig>()) ?? DEFAULT_POINTS;
}

interface Row {
  rsc_id: string; name: string; tier: string | null; lb_tier: string | null; division: string | null; mmr: number | null; sub: string | null;
  entry_id: number; team_name: string; placement: number; place_label: string; series_won: number; series_lost: number; games_won: number; games_lost: number;
  weight: number; bracket_name: string; bracket_count: number; event_id: number; event_name: string; event_number: number | null; season: number | null;
  game_mode: string; team_size: number; started_at: string | null; archived_at: string; team_count: number;
}

const ROWS_SQL = `SELECT em.rsc_id, em.name, em.tier, em.lb_tier, em.division, em.mmr, em.sub,
    e.id AS entry_id, e.team_name, e.placement, e.place_label, e.series_won, e.series_lost, e.games_won, e.games_lost,
    b.weight, b.name AS bracket_name, (SELECT COUNT(*) FROM event_brackets x WHERE x.event_id = ev.id) AS bracket_count,
    ev.id AS event_id, ev.name AS event_name, ev.number AS event_number, s.number AS season,
    ev.game_mode, ev.team_size, ev.started_at, ev.archived_at, b.team_count
  FROM entry_members em JOIN entries e ON e.id = em.entry_id JOIN event_brackets b ON b.id = e.bracket_id
  JOIN events ev ON ev.id = e.event_id LEFT JOIN seasons s ON s.id = ev.season_id`;

const when = (r: { started_at: string | null; archived_at: string }) => r.started_at ?? r.archived_at;
const round1 = (n: number) => Math.round(n * 10) / 10;

interface Filters { season: number | null; size: number | null; mode: string | null; tier: string | null; division: string | null }

function filters(url: URL): Filters {
  const num = (k: string) => { const v = url.searchParams.get(k); return v && v !== "all" && /^\d+$/.test(v) ? Number(v) : null; };
  const str = (k: string) => { const v = url.searchParams.get(k); return v && v !== "all" ? v.slice(0, 40) : null; };
  return { season: num("season"), size: num("size"), mode: str("mode"), tier: str("tier"), division: str("division") };
}

async function loadRows(db: D1Database, f: Partial<Filters>, rscId?: string): Promise<Row[]> {
  const where: string[] = ["ev.official = 1"], binds: unknown[] = [];
  if (f.season != null) { where.push("s.number = ?"); binds.push(f.season); }
  if (f.size != null) { where.push("ev.team_size = ?"); binds.push(f.size); }
  if (f.mode) { where.push("ev.game_mode = ?"); binds.push(f.mode); }
  if (f.tier) { where.push("LOWER(em.lb_tier) = LOWER(?)"); binds.push(f.tier); }
  if (f.division) { where.push("em.division = ?"); binds.push(f.division); }
  if (rscId) { where.push("em.rsc_id = ?"); binds.push(rscId); }
  const sql = `${ROWS_SQL} WHERE ${where.join(" AND ")}`;
  return (await db.prepare(sql).bind(...binds).all<Row>()).results;
}

export interface Standing {
  rscId: string; name: string; tier: string | null; events: number; titles: number; finals: number; top4: number;
  best: number | null; bestLabel: string | null; sw: number; sl: number; gw: number; gl: number; winPct: number; points: number; rank?: number;
}

/** Aggregate rows into a ranked leaderboard: points, then titles, best finish, series win %. */
export function leaderboard(rows: Row[], p: PointsConfig): Standing[] {
  const by = new Map<string, Row[]>();
  for (const r of rows) (by.get(r.rsc_id) ?? by.set(r.rsc_id, []).get(r.rsc_id)!).push(r);
  const out: Standing[] = [];
  for (const [rscId, rs] of by) {
    const latest = [...rs].sort((a, b) => when(b).localeCompare(when(a)))[0];
    const best = rs.reduce((m, r) => (r.placement < m.placement ? r : m), rs[0]);
    const sw = rs.reduce((n, r) => n + r.series_won, 0), sl = rs.reduce((n, r) => n + r.series_lost, 0);
    out.push({
      rscId, name: latest.name, tier: latest.tier, events: rs.length,
      titles: rs.filter((r) => r.placement === 1).length, finals: rs.filter((r) => r.placement <= 2).length, top4: rs.filter((r) => r.placement <= 4).length,
      best: best.placement, bestLabel: best.place_label, sw, sl,
      gw: rs.reduce((n, r) => n + r.games_won, 0), gl: rs.reduce((n, r) => n + r.games_lost, 0),
      winPct: sw + sl ? sw / (sw + sl) : 0,
      points: round1(rs.reduce((n, r) => n + pointsFor(r.placement, r.series_won, p) * r.weight, 0)),
    });
  }
  const cmp = (a: Standing, b: Standing) => b.points - a.points || b.titles - a.titles || (a.best ?? 999) - (b.best ?? 999) || b.winPct - a.winPct;
  out.sort((a, b) => cmp(a, b) || a.name.localeCompare(b.name));
  out.forEach((s, i) => (s.rank = i > 0 && cmp(out[i - 1], s) === 0 ? out[i - 1].rank : i + 1));
  return out;
}

async function meta(db: D1Database) {
  const [sr, cur] = await Promise.all([
    db.prepare("SELECT s.number, s.name, s.current, (SELECT COUNT(*) FROM events e WHERE e.season_id = s.id AND e.official = 1) AS events, (SELECT COUNT(*) FROM events e WHERE e.season_id = s.id) AS allEvents FROM seasons s ORDER BY s.number DESC").all<{ number: number; name: string; current: number; events: number }>(),
    currentSeason(db),
  ]);
  return { seasons: sr.results, current: cur?.number ?? null, tierOrder: await tierOrder(db), points: await getPoints(db) };
}

async function eventsList(db: D1Database, season: number | null, includeUnofficial = false) {
  const where = [...(season != null ? ["s.number = ?"] : []), ...(includeUnofficial ? [] : ["ev.official = 1"])];
  const { results } = await db.prepare(`SELECT ev.id, ev.name, ev.number, s.number AS season, ev.official, ev.game_mode AS gameMode, ev.team_size AS teamSize, ev.split,
      ev.started_at AS startedAt, ev.archived_at AS archivedAt, ev.team_count AS teamCount,
      (SELECT COUNT(*) FROM event_brackets b WHERE b.event_id = ev.id) AS brackets
    FROM events ev LEFT JOIN seasons s ON s.id = ev.season_id ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY COALESCE(ev.started_at, ev.archived_at) DESC, ev.id DESC`).bind(...(season != null ? [season] : [])).all<Record<string, unknown> & { id: number; name: string; teamCount: number; startedAt: string | null; archivedAt: string }>();
  // Champions per bracket.
  const champs = (await db.prepare(`SELECT e.event_id, b.name AS bracket, b.pos, e.team_name, json_group_array(json_object('rscId', em.rsc_id, 'name', em.name)) AS players
    FROM entries e JOIN event_brackets b ON b.id = e.bracket_id JOIN entry_members em ON em.entry_id = e.id
    WHERE e.placement = 1 GROUP BY e.id ORDER BY b.pos`).all<{ event_id: number; bracket: string; team_name: string; players: string }>()).results;
  return results.map((e) => ({
    ...e,
    champions: champs.filter((c) => c.event_id === e.id).map((c) => ({ bracket: c.bracket, team: c.team_name, players: JSON.parse(c.players) })),
  }));
}

export async function eventDetail(db: D1Database, id: number) {
  const ev = await db.prepare(`SELECT ev.id, ev.name, ev.number, ev.official, s.number AS season, s.name AS seasonName, ev.game_mode AS gameMode, ev.team_size AS teamSize,
      ev.signup_type AS signupType, ev.split, ev.started_at AS startedAt, ev.archived_at AS archivedAt, ev.team_count AS teamCount
    FROM events ev LEFT JOIN seasons s ON s.id = ev.season_id WHERE ev.id = ?`).bind(id).first();
  if (!ev) return null;
  const p = await getPoints(db);
  const [br, er, mr, rr] = await db.batch([
    db.prepare("SELECT id, name, format, team_count AS teamCount, weight FROM event_brackets WHERE event_id = ? ORDER BY pos").bind(id),
    db.prepare("SELECT id, bracket_id AS bracketId, team_name AS team, seed, placement, place_label AS place, series_won AS sw, series_lost AS sl, games_won AS gw, games_lost AS gl FROM entries WHERE event_id = ? ORDER BY placement, seed").bind(id),
    db.prepare("SELECT em.entry_id AS entryId, em.rsc_id AS rscId, em.name, em.tier, em.mmr, em.sub FROM entry_members em JOIN entries e ON e.id = em.entry_id WHERE e.event_id = ? ORDER BY em.sub IS NOT NULL, em.sub, em.rowid").bind(id),
    db.prepare("SELECT bracket_id AS bracketId, stage, round, round_name AS roundName, entry_a AS a, entry_b AS b, best_of AS bestOf, score_a AS scoreA, score_b AS scoreB, winner_entry AS winner, forfeit FROM results WHERE event_id = ? ORDER BY id").bind(id),
  ]);
  const members = mr.results as { entryId: number; rscId: string; name: string; tier: string | null; mmr: number | null; sub: string | null }[];
  const entries = (er.results as { id: number; bracketId: number; placement: number; sw: number }[]).map((e) => ({ ...e, players: members.filter((m) => m.entryId === e.id) }));
  const brackets = (br.results as { id: number; weight: number }[]).map((b) => ({
    ...b,
    entries: entries.filter((e) => e.bracketId === b.id).map((e) => ({ ...e, points: round1(pointsFor(e.placement, e.sw, p) * b.weight) })),
    results: (rr.results as { bracketId: number }[]).filter((r) => r.bracketId === b.id),
  }));
  return { event: ev, brackets };
}

async function playerDetail(db: D1Database, rscId: string) {
  const rows = await loadRows(db, {}, rscId);
  if (!rows.length) return null;
  const p = await getPoints(db);
  rows.sort((a, b) => when(b).localeCompare(when(a)) || b.event_id - a.event_id);
  // One subquery instead of an IN (?, ?, …) list: D1 caps bound parameters at 100, which a veteran's history would exceed.
  const mates = (await db.prepare("SELECT entry_id AS entryId, rsc_id AS rscId, name, sub FROM entry_members WHERE rsc_id != ?1 AND entry_id IN (SELECT entry_id FROM entry_members WHERE rsc_id = ?1)").bind(rscId).all<{ entryId: number; rscId: string; name: string; sub: string | null }>()).results;
  const history = rows.map((r) => ({
    eventId: r.event_id, event: r.event_name, number: r.event_number, season: r.season, date: when(r), gameMode: r.game_mode, teamSize: r.team_size,
    bracket: r.bracket_count > 1 ? r.bracket_name : null, team: r.team_name, teammates: mates.filter((m) => m.entryId === r.entry_id).map(({ rscId, name, sub }) => ({ rscId, name, sub })), sub: r.sub,
    place: r.place_label, placement: r.placement, of: r.team_count, sw: r.series_won, sl: r.series_lost, gw: r.games_won, gl: r.games_lost,
    tier: r.tier, lbTier: r.lb_tier, mmr: r.mmr, points: round1(pointsFor(r.placement, r.series_won, p) * r.weight),
  }));
  // Ranks: all-time, and the latest season played.
  const all = leaderboard(await loadRows(db, {}), p);
  const lastSeason = rows.find((r) => r.season != null)?.season ?? null;
  const seasons = [...new Set(rows.map((r) => r.season).filter((s): s is number => s != null))];
  const bySeason = [];
  for (const s of seasons) {
    const lb = leaderboard(await loadRows(db, { season: s }), p);
    const me = lb.find((x) => x.rscId === rscId);
    if (me) bySeason.push({ season: s, ...me, of: lb.length });
  }
  const meAll = all.find((x) => x.rscId === rscId)!;
  const tm = new Map<string, { rscId: string; name: string; n: number }>();
  for (const m of mates) { const x = tm.get(m.rscId) ?? { rscId: m.rscId, name: m.name, n: 0 }; x.n++; tm.set(m.rscId, x); }
  return {
    rscId, name: rows[0].name, tier: rows[0].tier, lastSeason,
    allTime: { ...meAll, of: all.length }, seasons: bySeason, history,
    teammates: [...tm.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, 8),
  };
}

async function hallOfFame(db: D1Database) {
  const p = await getPoints(db);
  const all = leaderboard(await loadRows(db, {}), p);
  const seasons = (await db.prepare("SELECT number, name FROM seasons ORDER BY number DESC").all<{ number: number; name: string }>()).results;
  const seasonLeaders = [];
  for (const s of seasons) {
    const lb = leaderboard(await loadRows(db, { season: s.number }), p);
    if (lb.length) seasonLeaders.push({ season: s.number, name: s.name, top: lb.slice(0, 3) });
  }
  return {
    titles: [...all].filter((x) => x.titles > 0).sort((a, b) => b.titles - a.titles || b.finals - a.finals || b.points - a.points).slice(0, 15),
    points: all.slice(0, 15),
    seasonLeaders,
  };
}

/** Signed-in home summary: last event, the viewer's own season, top 5, and the all-time title leader. */
export async function homeSummary(db: D1Database, rscId: string | null) {
  const [cur, p] = await Promise.all([currentSeason(db), getPoints(db)]);
  const slim = (s: Standing) => ({ rscId: s.rscId, name: s.name, tier: s.tier, rank: s.rank, events: s.events, titles: s.titles, points: s.points });
  const season = cur ? leaderboard(await loadRows(db, { season: cur.number }), p) : [];
  const [events, allRows, mine] = await Promise.all([eventsList(db, null), loadRows(db, {}), rscId ? loadRows(db, {}, rscId) : Promise.resolve([] as Row[])]);
  const all = leaderboard(allRows, p);
  const leader = [...all].sort((a, b) => b.titles - a.titles || b.finals - a.finals || b.points - a.points)[0];
  const meSeason = rscId ? season.find((s) => s.rscId === rscId) : undefined;
  const meAll = rscId ? leaderboard(mine, p)[0] : undefined;
  const last = events[0];
  return {
    season: cur ? { number: cur.number, name: cur.name } : null,
    lastEvent: last ? { id: last.id, name: last.name, teamCount: last.teamCount, date: when({ started_at: last.startedAt, archived_at: last.archivedAt }), champions: last.champions } : null,
    top: season.slice(0, 5).map(slim),
    seasonPlayers: season.length,
    me: rscId ? {
      played: mine.length > 0,
      season: meSeason ? { ...slim(meSeason), best: meSeason.bestLabel, of: season.length } : null,
      allTime: meAll ? { events: meAll.events, titles: meAll.titles, best: meAll.bestLabel, points: meAll.points } : null,
    } : null,
    hof: leader && leader.titles > 0 ? { rscId: leader.rscId, name: leader.name, titles: leader.titles } : null,
  };
}

/** MMR is for staff only (they get it in the event export), so no stats answer carries it. */
const noMmr = (d: unknown) => JSON.parse(JSON.stringify(d, (k, v) => (k === "mmr" ? undefined : v)));

/** Public, read-only: /api/stats/... */
export async function handleStats(req: Request, db: D1Database, url: URL): Promise<Response> {
  if (req.method !== "GET") return json({ error: "Not found" }, 404);
  const path = url.pathname;
  if (path === "/api/stats/meta") return json(await meta(db));
  if (path === "/api/stats/leaderboard") {
    const f = filters(url);
    return json({ rows: leaderboard(await loadRows(db, f), await getPoints(db)) });
  }
  if (path === "/api/stats/archive") return json({ events: await eventsList(db, filters(url).season) });
  if (path === "/api/stats/hof") return json(await hallOfFame(db));
  const ev = path.match(/^\/api\/stats\/archive\/(\d+)$/);
  if (ev) { const d = await eventDetail(db, Number(ev[1])); return d ? json(noMmr(d)) : json({ error: "Event not found." }, 404); }
  const pl = path.match(/^\/api\/stats\/players\/([A-Za-z0-9]{1,32})$/);
  if (pl) { const d = await playerDetail(db, pl[1]); return d ? json(noMmr(d)) : json({ error: "No results for this player yet." }, 404); }
  return json({ error: "Not found" }, 404);
}

// ---------- admin ----------

export async function handleHistoryAdmin(req: Request, db: D1Database, path: string): Promise<Response | null> {
  if (path === "/api/admin/history" && req.method === "GET") {
    const brackets = (await db.prepare("SELECT id, event_id, name, weight FROM event_brackets ORDER BY pos").all<{ id: number; event_id: number; name: string; weight: number }>()).results;
    const events = (await eventsList(db, null, true)).map((e) => ({ ...e, bracketList: brackets.filter((b) => b.event_id === e.id).map(({ id, name, weight }) => ({ id, name, weight })) }));
    return json({ ...(await meta(db)), events, seasonList: (await db.prepare("SELECT id, number, name, current FROM seasons ORDER BY number DESC").all()).results });
  }
  if (path === "/api/admin/seasons" && req.method === "POST") {
    const b = await readBody<{ number?: number; name?: string; current?: boolean }>(req);
    const n = Number(b?.number);
    if (!Number.isInteger(n) || n < 1 || n > 9999) return json({ error: "Season number must be a whole number." }, 400);
    const name = String(b?.name ?? "").trim().slice(0, 60) || `Season ${n}`;
    if (await db.prepare("SELECT 1 FROM seasons WHERE number = ?").bind(n).first()) return json({ error: `Season ${n} already exists.` }, 409);
    const stmts = [db.prepare("INSERT INTO seasons (number, name, current) VALUES (?, ?, ?)").bind(n, name, b?.current ? 1 : 0)];
    if (b?.current) stmts.unshift(db.prepare("UPDATE seasons SET current = 0"));
    await db.batch(stmts);
    return json({ ok: true });
  }
  const sm = path.match(/^\/api\/admin\/seasons\/(\d+)$/);
  if (sm && req.method === "PUT") {
    const id = Number(sm[1]);
    if (!(await db.prepare("SELECT 1 FROM seasons WHERE id = ?").bind(id).first())) return json({ error: "Season not found." }, 404);
    const b = await readBody<{ name?: string; current?: boolean }>(req);
    const stmts: D1PreparedStatement[] = [];
    if (b?.name !== undefined) {
      const name = String(b.name).trim().slice(0, 60);
      if (!name) return json({ error: "Name is required." }, 400);
      stmts.push(db.prepare("UPDATE seasons SET name = ? WHERE id = ?").bind(name, id));
    }
    if (b?.current) stmts.push(db.prepare("UPDATE seasons SET current = 0"), db.prepare("UPDATE seasons SET current = 1 WHERE id = ?").bind(id));
    if (stmts.length) await db.batch(stmts);
    return json({ ok: true });
  }
  if (sm && req.method === "DELETE") {
    const id = Number(sm[1]);
    if (await db.prepare("SELECT 1 FROM events WHERE season_id = ?").bind(id).first()) return json({ error: "This season has events. Move or delete them first." }, 400);
    const s = await db.prepare("SELECT current FROM seasons WHERE id = ?").bind(id).first<{ current: number }>();
    if (s?.current) return json({ error: "Make another season current first." }, 400);
    await db.prepare("DELETE FROM seasons WHERE id = ?").bind(id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/points" && req.method === "PUT") {
    const b = await readBody<Partial<PointsConfig>>(req);
    const keys = ["first", "second", "top4", "top8", "played", "series_win"] as const;
    const v: Record<string, number> = {};
    for (const k of keys) {
      const n = Number(b?.[k]);
      if (!Number.isInteger(n) || n < 0 || n > 10000) return json({ error: "Points must be whole numbers from 0 to 10000." }, 400);
      v[k] = n;
    }
    await db.prepare("UPDATE points_config SET first = ?, second = ?, top4 = ?, top8 = ?, played = ?, series_win = ? WHERE id = 1").bind(...keys.map((k) => v[k])).run();
    return json({ ok: true });
  }
  const ex = path.match(/^\/api\/admin\/events\/(\d+)\/export$/);
  if (ex && req.method === "GET") return exportEvent(db, Number(ex[1]));
  const em = path.match(/^\/api\/admin\/events\/(\d+)$/);
  if (em && req.method === "PUT") {
    const id = Number(em[1]);
    if (!(await db.prepare("SELECT 1 FROM events WHERE id = ?").bind(id).first())) return json({ error: "Event not found." }, 404);
    const b = await readBody<{ name?: string; season?: number; number?: number | null; weights?: Record<string, number>; official?: boolean }>(req);
    const stmts: D1PreparedStatement[] = [];
    if (b?.official !== undefined) {
      // Making it official gives it the next number in its season; making it unofficial frees its number.
      const cur = (await db.prepare("SELECT e.official, s.number AS season FROM events e LEFT JOIN seasons s ON s.id = e.season_id WHERE e.id = ?").bind(id).first<{ official: number; season: number | null }>())!;
      if (b.official && !cur.official) stmts.push(db.prepare("UPDATE events SET official = 1, number = ? WHERE id = ?").bind(await nextEventNumber(db, cur.season), id));
      if (!b.official && cur.official) stmts.push(db.prepare("UPDATE events SET official = 0, number = NULL WHERE id = ?").bind(id));
    }
    if (b?.name !== undefined) {
      const name = String(b.name).trim().slice(0, 100);
      if (!name) return json({ error: "Name is required." }, 400);
      stmts.push(db.prepare("UPDATE events SET name = ? WHERE id = ?").bind(name, id));
    }
    if (b?.season !== undefined) {
      const s = await db.prepare("SELECT id FROM seasons WHERE number = ?").bind(Number(b.season)).first<{ id: number }>();
      if (!s) return json({ error: "That season doesn't exist. Add it first." }, 400);
      stmts.push(db.prepare("UPDATE events SET season_id = ? WHERE id = ?").bind(s.id, id));
    }
    if (b?.number !== undefined) {
      const n = b.number === null ? null : Number(b.number);
      if (n !== null && (!Number.isInteger(n) || n < 1 || n > 9999)) return json({ error: "Event number must be a whole number." }, 400);
      stmts.push(db.prepare("UPDATE events SET number = ? WHERE id = ?").bind(n, id));
    }
    for (const [bid, w] of Object.entries(b?.weights ?? {})) {
      const n = Number(w);
      if (!(n >= 0 && n <= 10)) return json({ error: "Weights must be between 0 and 10." }, 400);
      stmts.push(db.prepare("UPDATE event_brackets SET weight = ? WHERE id = ? AND event_id = ?").bind(n, Number(bid), id));
    }
    if (stmts.length) await db.batch(stmts);
    return json({ ok: true });
  }
  if (em && req.method === "DELETE") {
    const id = Number(em[1]);
    await deleteEvent(db, id);
    await db.prepare("UPDATE tournament SET event_id = NULL WHERE event_id = ?").bind(id).run();
    return json({ ok: true });
  }
  return null;
}

// ---------- export ----------

const FMT_NAME: Record<string, string> = { single: "Single elimination", double: "Double elimination", groups: "Groups → playoffs", swiss: "Swiss → playoffs" };

/** One workbook per event: Summary, one sheet per bracket (standings + every result), and a Players sheet. */
async function exportEvent(db: D1Database, id: number): Promise<Response> {
  const d = await eventDetail(db, id);
  if (!d) return json({ error: "Event not found." }, 404);
  const e = d.event as Record<string, any>;
  const multi = d.brackets.length > 1;
  const sheets: Sheet[] = [];
  const when = e.startedAt ?? e.archivedAt;
  sheets.push({
    name: "Summary", widths: [20, 40], bold: [0],
    rows: [["Event", e.name], ["Season", e.seasonName ?? ""], ["Event number", e.number ?? ""], ["Date", String(when ?? "").slice(0, 10)],
      ["Mode", `${e.gameMode} ${e.teamSize}v${e.teamSize}`], ["Teams", e.teamCount], ["Counts toward stats", e.official ? "Yes" : "No (unofficial)"], [],
      ["Bracket", "Format", "Teams", "Points weight"], ...d.brackets.map((b: any) => [b.name, FMT_NAME[b.format] ?? b.format, b.teamCount, b.weight])],
  });
  sheets[0].bold = [0, 8];
  const players: Cell[][] = [["Bracket", "Finish", "Team", "Player", "RSC ID", "Tier", "MMR", "Sub"]];
  for (const b of d.brackets as any[]) {
    const byEntry = new Map<number, any>(b.entries.map((x: any) => [x.id, x]));
    const nm = (eid: number) => byEntry.get(eid)?.team ?? "?";
    const rows: Cell[][] = [["Finish", "Team", "Players", "Seed", "Series W", "Series L", "Games W", "Games L", "Points"]];
    for (const x of b.entries) rows.push([x.place, x.team, x.players.map((p: any) => p.name + (p.sub === "in" ? " (sub)" : p.sub === "out" ? " (subbed out)" : "")).join(", "), x.seed, x.sw, x.sl, x.gw, x.gl, x.points]);
    rows.push([], ["Round", "Team A", "Score A", "Score B", "Team B", "Winner", "Best of", "Forfeit"]);
    const headerRow = rows.length - 1;
    for (const r of b.results) rows.push([r.roundName, nm(r.a), r.scoreA, r.scoreB, nm(r.b), nm(r.winner), r.bestOf, r.forfeit ? `Forfeit by ${r.forfeit === "a" ? nm(r.a) : nm(r.b)}` : ""]);
    sheets.push({ name: b.name, rows, bold: [0, headerRow], widths: [18, 28, 40, 10, 10, 10, 10, 10, 10] });
    for (const x of b.entries) for (const p of x.players) players.push([multi ? b.name : "", x.place, x.team, p.name, p.rscId, p.tier, p.mmr, p.sub === "in" ? "Subbed in" : p.sub === "out" ? "Subbed out" : ""]);
  }
  sheets.push({ name: "Players", rows: players, bold: [0], widths: [18, 12, 28, 24, 14, 14, 8, 12] });
  const file = String(e.name).replace(/[^A-Za-z0-9 ._-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "event";
  return new Response(buildXlsx(sheets), { headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${file}.xlsx"`, "Cache-Control": "no-store",
  } });
}
