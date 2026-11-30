// Live bracket: go-live, score reporting/confirm/dispute, admin overrides and forfeits, advancement.
import { buildDoubleElim, buildGroups, GROUP_LETTERS, GROUP_SIZES, groupFeeds, buildSingleElim, buildSwiss, DOUBLE_MAX, DOUBLE_MIN, roundName, splitGroups, standings, SWISS_SIZES, swissOrder, swissPairings, swissPlayoffSlots, swissRecords, swissRules, TIEBREAK_GAMES, validFixedScore, validGrandFinal, validScore, type GroupMatch, type SeriesSpec } from "./bracket";

/** Fixed-length series play every game; the grand final counts the upper team's free game; everything else is best-of. */
const scoreOk = (s: { bracket: string; best_of: number; fixed: number }, a: number, b: number) =>
  s.fixed ? validFixedScore(s.best_of, a, b) : s.bracket === "GF" ? validGrandFinal(a, b) : validScore(s.best_of, a, b);
const scoreHelp = (s: { bracket: string; best_of: number; fixed: number }) =>
  s.fixed ? (s.best_of === 1 ? "Tiebreaker is one game: 1-0." : `Play all ${s.best_of} games: ${s.best_of}-0 or ${Math.ceil(s.best_of / 2)}-${Math.floor(s.best_of / 2)}.`)
    : s.bracket === "GF" ? "Grand final is first to 4, and the upper bracket team starts 1-0. Enter the series score including that free game (e.g. 4-2, or 3-4 if the lower bracket team wins)."
    : `Not a valid Bo${s.best_of} result. The winner needs exactly ${Math.floor(s.best_of / 2) + 1} wins.`;
import { json, readBody } from "./http";
import { syncArchive } from "./history";
import { getRatings, nameMap } from "./sheets";
import { MIN_BRACKET_TEAMS } from "./split";
import { getTournament, loadBrackets, loadState, teamIssues, tierOrder, type TournamentRow } from "./tournament";

type Side = "a" | "b";
interface SeriesRow {
  id: number; round: number; bracket: string; slot: number;
  team_a: number | null; team_b: number | null; best_of: number;
  score_a: number | null; score_b: number | null; status: string;
  winner: number | null; forfeit: Side | null;
  next_win: number | null; next_win_side: Side | null;
  next_lose: number | null; next_lose_side: Side | null;
  grp: string | null;
  bracket_id: number | null;
  fixed: number;
}

const ACTIVE_REPORT = "status IN ('pending','disputed')";
const getSeries = (db: D1Database, id: number) => db.prepare("SELECT * FROM series WHERE id = ?").bind(id).first<SeriesRow>();

// ---------- advancement ----------

/** Put a team (or nothing) into one side of a series. If that invalidates a finished result, clear it and cascade. */
async function setSlot(db: D1Database, id: number, side: Side, team: number | null): Promise<void> {
  const s = await getSeries(db, id);
  if (!s || s[`team_${side}`] === team) return;
  if (s.status === "complete") await clearResult(db, s);
  const a = side === "a" ? team : s.team_a;
  const b = side === "b" ? team : s.team_b;
  await db.batch([
    db.prepare(`UPDATE series SET team_${side} = ?, status = ? WHERE id = ?`).bind(team, a !== null && b !== null ? "ready" : "waiting", id),
    db.prepare(`UPDATE reports SET status = 'overridden' WHERE series_id = ? AND ${ACTIVE_REPORT}`).bind(id),
  ]);
}

/**
 * What would this edit wipe? Editing an earlier Swiss result re-pairs every later round, and a group result can change who
 * reaches the playoff. Returns a sentence for the confirm box, or null when nothing recorded is at risk.
 */
async function editImpact(db: D1Database, s: SeriesRow, newWinner: number | null | "clear"): Promise<string | null> {
  if (s.status !== "complete" || (s.bracket !== "S" && s.bracket !== "G")) return null;
  const count = async (where: string, ...args: unknown[]) => {
    const r = await db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(status = 'complete'), 0) AS done FROM series WHERE bracket_id IS ? AND status != 'bye' AND ${where}`).bind(s.bracket_id, ...args).first<{ n: number; done: number }>();
    return r ?? { n: 0, done: 0 };
  };
  const plural = (n: number, w: string) => `${n} ${w === "series" || n === 1 ? w : w + "s"}`;
  if (s.bracket === "S") {
    if (newWinner !== "clear" && newWinner === s.winner) return null; // same winner: pairings and records stay
    const later = await count("bracket = 'S' AND round > ?", s.round);
    const playoff = await count("bracket IN ('W','L','GF')");
    const parts: string[] = [];
    if (later.n) parts.push(`all later Swiss rounds (${plural(later.n, "series")}, ${later.done} already scored) will be deleted and re-paired`);
    if (playoff.done) parts.push(`${plural(playoff.done, "playoff result")} may be reset`);
    return parts.length ? `Changing this Swiss result: ${parts.join("; ")}.` : null;
  }
  const tb = await count("bracket = 'G' AND round = 4");
  const playoff = await count("bracket IN ('W','L','GF')");
  const parts: string[] = [];
  if (tb.done) parts.push(`${plural(tb.done, "tiebreaker result")} may be redone`);
  if (playoff.done) parts.push(`${plural(playoff.done, "playoff result")} may be reset if the qualifiers change`);
  return parts.length ? `Changing this group result: ${parts.join("; ")}.` : null;
}

/** Undo a finished series and pull its winner/loser back out of later series. */
async function clearResult(db: D1Database, s: SeriesRow): Promise<void> {
  await db.prepare("UPDATE series SET score_a = NULL, score_b = NULL, winner = NULL, forfeit = NULL, status = ? WHERE id = ?")
    .bind(s.team_a !== null && s.team_b !== null ? "ready" : "waiting", s.id).run();
  if (s.next_win) await setSlot(db, s.next_win, s.next_win_side!, null);
  if (s.next_lose) await setSlot(db, s.next_lose, s.next_lose_side!, null);
  if (s.bracket === "G") await syncGroups(db, s.bracket_id);
  if (s.bracket === "S") { await dropSwissAfter(db, s); await syncSwiss(db, s.bracket_id); }
}

async function applyResult(db: D1Database, s: SeriesRow, scoreA: number | null, scoreB: number | null, forfeit: Side | null) {
  const winner = forfeit ? (forfeit === "a" ? s.team_b! : s.team_a!) : scoreA! > scoreB! ? s.team_a! : s.team_b!;
  const loser = winner === s.team_a ? s.team_b! : s.team_a!;
  await db.prepare("UPDATE series SET score_a = ?, score_b = ?, forfeit = ?, winner = ?, status = 'complete' WHERE id = ?")
    .bind(scoreA, scoreB, forfeit, winner, s.id).run();
  // setSlot is a no-op if the same team is already there, so re-scoring without changing the winner keeps later results.
  if (s.next_win) await setSlot(db, s.next_win, s.next_win_side!, winner);
  if (s.next_lose) await setSlot(db, s.next_lose, s.next_lose_side!, loser);
  if (s.bracket === "G") await syncGroups(db, s.bracket_id);
  if (s.bracket === "S") {
    // A different winner changes records, so later rounds are re-paired. A score-only change keeps them.
    if (s.winner !== null && s.winner !== winner) await dropSwissAfter(db, s);
    await syncSwiss(db, s.bracket_id);
  }
}

const toMatch = (s: SeriesRow): GroupMatch => ({ teamA: s.team_a!, teamB: s.team_b!, scoreA: s.score_a, scoreB: s.score_b, winner: s.winner, forfeit: s.forfeit, bestOf: s.best_of, complete: s.status === "complete", fixed: !!s.fixed });

// ---------- Swiss ----------

/** Delete Swiss rounds after this series' round (they get re-paired). */
async function dropSwissAfter(db: D1Database, s: SeriesRow) {
  await db.batch([
    db.prepare("DELETE FROM reports WHERE series_id IN (SELECT id FROM series WHERE bracket = 'S' AND bracket_id IS ? AND round > ?)").bind(s.bracket_id, s.round),
    db.prepare("DELETE FROM series WHERE bracket = 'S' AND bracket_id IS ? AND round > ?").bind(s.bracket_id, s.round),
  ]);
}

async function swissState(db: D1Database, bid: number | null) {
  const [sr, tr] = await db.batch([
    db.prepare("SELECT * FROM series WHERE bracket = 'S' AND bracket_id IS ? ORDER BY round, slot").bind(bid),
    db.prepare("SELECT id FROM teams WHERE bracket_id IS ? ORDER BY seed, id").bind(bid),
  ]);
  const series = sr.results as SeriesRow[];
  const ids = (tr.results as { id: number }[]).map((t) => t.id);
  const rec = swissRecords(ids, series.map(toMatch), swissRules(ids.length));
  const done = series.length > 0 && series.every((s) => s.status === "complete");
  const finished = done && [...rec.values()].every((r) => r.status !== "active");
  return { series, ids, rec, done, finished, round: Math.max(0, ...series.map((s) => s.round)) };
}

/** Pair the next round once the current one is done; when Swiss is over, seed the playoff (else keep it empty). */
async function syncSwiss(db: D1Database, bid: number | null) {
  const st = await swissState(db, bid);
  if (!st.series.length) return;
  if (st.done && !st.finished) {
    const pairs = swissPairings(st.ids, st.rec);
    const base = (await db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM series").first<{ m: number }>())!.m;
    const bo = st.series[0].best_of;
    await db.batch(pairs.map(([a, b], i) => db.prepare("INSERT INTO series (id, round, bracket, slot, team_a, team_b, best_of, status, bracket_id) VALUES (?, ?, 'S', ?, ?, ?, ?, 'ready', ?)")
      .bind(base + 1 + i, st.round + 1, i, a, b, bo, bid)));
  }
  const firsts = (await db.prepare("SELECT id, slot, team_a, team_b FROM series WHERE bracket = 'W' AND round = 1 AND bracket_id IS ? ORDER BY slot").bind(bid).all<{ id: number; slot: number; team_a: number | null; team_b: number | null }>()).results;
  const advanced = st.finished ? swissOrder(st.ids, st.rec).filter((r) => r.status === "advanced").map((r) => r.id) : null;
  const slots = advanced ? swissPlayoffSlots(advanced) : firsts.map((f) => ({ slot: f.slot, a: null, b: null }));
  for (const f of firsts) {
    // Only touch slots that change (each setSlot reads the series first), which keeps result requests small.
    const want = slots.find((x) => x.slot === f.slot)!;
    if (f.team_a !== want.a) await setSlot(db, f.id, "a", want.a);
    if (f.team_b !== want.b) await setSlot(db, f.id, "b", want.b);
  }
}

async function groupTables(db: D1Database, bid: number | null) {
  const [sr, tr] = await db.batch([
    db.prepare("SELECT * FROM series WHERE bracket = 'G' AND bracket_id IS ?").bind(bid),
    db.prepare("SELECT id, grp FROM teams WHERE grp IS NOT NULL AND bracket_id IS ? ORDER BY seed, id").bind(bid),
  ]);
  const series = sr.results as SeriesRow[];
  const teams = tr.results as { id: number; grp: string }[];
  const letters = [...new Set(teams.map((t) => t.grp))].sort();
  return letters.map((g) => {
    const reg = series.filter((s) => s.grp === g && s.round <= 3);
    const tb1 = series.find((s) => s.grp === g && s.round === 4 && s.slot === 0) ?? null;
    const tb2 = series.find((s) => s.grp === g && s.round === 4 && s.slot === 1) ?? null;
    const regDone = reg.length > 0 && reg.every((s) => s.status === "complete");
    const { table, tie } = standings(teams.filter((t) => t.grp === g).map((t) => t.id), reg.map(toMatch));
    const tieOpen = regDone && tie !== null;
    // Tiebreaker decided: TB2 winner, TB2 loser, TB1 loser take the tied places in that order.
    if (tieOpen && tb2?.status === "complete" && tb1?.status === "complete") {
      const order = [tb2.winner!, tb2.winner === tb2.team_a ? tb2.team_b! : tb2.team_a!, tb1.winner === tb1.team_a ? tb1.team_b! : tb1.team_a!];
      const at = table.findIndex((r) => tie.includes(r.id));
      const rows = order.map((id) => table.find((r) => r.id === id)!);
      table.splice(at, rows.length, ...rows);
    }
    const done = regDone && (!tie || tb2?.status === "complete");
    return { grp: g, regDone, done, table, tie: tieOpen ? tie : null, tb1, tb2 };
  });
}

/**
 * Keeps each group's tiebreaker in step with its table, then fills the first playoff round (semis for 2 groups, quarters for 4) from finished groups.
 * Tiebreaker for a 3-way tie (draw order T1, T2, T3): T2 v T3, winner v T1, one game each.
 * Reopening a group pulls its teams back out of the semis.
 */
async function syncGroups(db: D1Database, bid: number | null) {
  for (const g of await groupTables(db, bid)) {
    const want = g.tie;
    const have = g.tb1 && g.tb2 ? [g.tb2.team_a, g.tb1.team_a, g.tb1.team_b] : null;
    if (have && (!want || want.join() !== have.join())) {
      await db.batch([
        db.prepare("DELETE FROM reports WHERE series_id IN (SELECT id FROM series WHERE bracket = 'G' AND bracket_id IS ? AND grp = ? AND round = 4)").bind(bid, g.grp),
        db.prepare("DELETE FROM series WHERE bracket = 'G' AND bracket_id IS ? AND grp = ? AND round = 4 AND slot = 0").bind(bid, g.grp),
        db.prepare("DELETE FROM series WHERE bracket = 'G' AND bracket_id IS ? AND grp = ? AND round = 4 AND slot = 1").bind(bid, g.grp),
      ]);
    }
    if (want && (!have || want.join() !== have.join())) {
      const base = (await db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM series").first<{ m: number }>())!.m;
      await db.batch([
        db.prepare("INSERT INTO series (id, round, bracket, slot, team_a, team_b, best_of, status, grp, bracket_id, fixed) VALUES (?, 4, 'G', 1, ?, NULL, ?, 'waiting', ?, ?, 1)").bind(base + 2, want[0], TIEBREAK_GAMES, g.grp, bid),
        db.prepare("INSERT INTO series (id, round, bracket, slot, team_a, team_b, best_of, status, grp, next_win, next_win_side, bracket_id, fixed) VALUES (?, 4, 'G', 0, ?, ?, ?, 'ready', ?, ?, 'b', ?, 1)").bind(base + 1, want[1], want[2], TIEBREAK_GAMES, g.grp, base + 2, bid),
      ]);
    }
  }
  const firstRound = (await db.prepare("SELECT id, slot, team_a, team_b FROM series WHERE bracket = 'W' AND round = 1 AND bracket_id IS ? ORDER BY slot").bind(bid).all<{ id: number; slot: number; team_a: number | null; team_b: number | null }>()).results;
  const tables = await groupTables(db, bid);
  if (firstRound.length !== tables.length) return;
  const feeds = groupFeeds(tables.length);
  for (const g of tables) {
    const f = feeds[GROUP_LETTERS.indexOf(g.grp)];
    if (!f) continue;
    const [first, second] = g.done ? [g.table[0].id, g.table[1].id] : [null, null];
    const put = async ([i, side]: [number, Side], team: number | null) => { const s = firstRound[i]; if (s[`team_${side}`] !== team) await setSlot(db, s.id, side, team); };
    await put(f.first as [number, Side], first);
    await put(f.second as [number, Side], second);
  }
}

// ---------- teams removed by staff during the bracket ----------

const REMOVED = "SELECT id FROM teams WHERE removed_at IS NOT NULL";

/**
 * A team removed mid-event forfeits every series it's in: the ones ready now, and later ones as they come up
 * (Swiss pairings, the lower bracket). Group-stage games are forfeited all at once; others `limit` per call,
 * which keeps every request well inside the Free plan's query limit. Called after every result.
 */
async function forfeitRemoved(db: D1Database, limit = 1) {
  const { results } = await db.prepare(`SELECT * FROM series WHERE status = 'ready' AND (team_a IN (${REMOVED}) OR team_b IN (${REMOVED})) ORDER BY round, id`).all<SeriesRow>();
  if (!results.length) return;
  const gone = new Set((await db.prepare(REMOVED).all<{ id: number }>()).results.map((r) => r.id));
  const side = (s: SeriesRow): Side => (gone.has(s.team_a!) ? "a" : "b");
  const group = results.filter((s) => s.bracket === "G" && !s.next_win);
  if (group.length) {
    await db.batch(group.flatMap((s) => [
      db.prepare(`UPDATE reports SET status = 'overridden' WHERE series_id = ? AND ${ACTIVE_REPORT}`).bind(s.id),
      db.prepare("UPDATE series SET score_a = NULL, score_b = NULL, forfeit = ?, winner = ?, status = 'complete' WHERE id = ?").bind(side(s), side(s) === "a" ? s.team_b : s.team_a, s.id),
    ]));
    for (const bid of new Set(group.map((s) => s.bracket_id))) await syncGroups(db, bid);
  }
  for (const s of results.filter((x) => !group.includes(x)).slice(0, limit)) {
    await db.prepare(`UPDATE reports SET status = 'overridden' WHERE series_id = ? AND ${ACTIVE_REPORT}`).bind(s.id).run();
    await applyResult(db, s, null, null, side(s));
  }
}

/** Staff: remove a team from a live bracket (no-show, unresponsive). Its results so far stay; everything left is a forfeit. */
export async function handleRemoveTeam(req: Request, db: D1Database, path: string): Promise<Response | null> {
  const m = path.match(/^\/api\/admin\/teams\/(\d+)\/remove$/);
  if (!m || req.method !== "POST") return null;
  const t = await getTournament(db);
  if (!t || t.status !== "live") return json({ error: "Only while the bracket is live. Before that, drop the team in team review." }, 400);
  const team = await db.prepare("SELECT t.id, t.removed_at, b.status FROM teams t JOIN brackets b ON b.id = t.bracket_id WHERE t.id = ?").bind(Number(m[1])).first<{ id: number; removed_at: string | null; status: string }>();
  if (!team) return json({ error: "Team not found." }, 404);
  if (team.status === "complete") return json({ error: "That bracket is finished." }, 400);
  if (!team.removed_at) await db.prepare("UPDATE teams SET removed_at = datetime('now') WHERE id = ?").bind(team.id).run();
  await forfeitRemoved(db);
  await syncCompletion(db);
  await syncArchive(db);
  return json({ ok: true });
}

/** A bracket is complete when its final is; the event is complete when every bracket is. */
async function syncCompletion(db: D1Database) {
  await forfeitRemoved(db);
  const brackets = (await loadBrackets(db)).filter((b) => b.status !== "review");
  let all = brackets.length > 0;
  for (const b of brackets) {
    const final = await db.prepare("SELECT status FROM series WHERE bracket_id = ? AND next_win IS NULL AND bracket NOT IN ('L','G','S') ORDER BY id DESC LIMIT 1").bind(b.id).first<{ status: string }>();
    const done = final?.status === "complete";
    if (!done) all = false;
    if ((b.status === "complete") !== done) await db.prepare("UPDATE brackets SET status = ? WHERE id = ?").bind(done ? "complete" : "live", b.id).run();
  }
  await db.prepare("UPDATE tournament SET status = ? WHERE id = 1 AND status IN ('live','complete')").bind(all ? "complete" : "live").run();
}

// ---------- go live / reset ----------

export const FORMATS = ["single", "double", "groups", "swiss"] as const;
export type Format = (typeof FORMATS)[number];

/**
 * Start every bracket at once. Format per bracket (chosen now, after team review): single for any count,
 * double for 8 or fewer, groups for exactly 8. With more than one bracket each needs at least 4 teams.
 */
export async function goLive(db: D1Database, t: TournamentRow, formats: Record<string, string>, fallback: string): Promise<string | null> {
  const brackets = await loadBrackets(db);
  if (!brackets.length) return "There are no brackets. Go back to signups closed and start team review again.";
  const { signups, members } = await loadState(db);
  const teamIds = [...new Set(members.map((x) => x.teamId))];
  const bracketOf = new Map(members.map((x) => [x.teamId, x.bracketId]));
  const loose = teamIds.filter((id) => !brackets.some((b) => b.id === bracketOf.get(id))).length;
  if (loose) return `${loose} team(s) aren't in a bracket.`;
  const plan = brackets.map((b) => ({ b, ids: teamIds.filter((id) => bracketOf.get(id) === b.id), format: String(formats[b.id] ?? fallback) as Format }));
  for (const { b, ids, format } of plan) {
    const name = brackets.length > 1 ? `${b.name}: ` : "";
    if (!FORMATS.includes(format)) return `${name}pick single elimination, double elimination, groups or Swiss.`;
    if (format === "swiss" && !SWISS_SIZES.includes(ids.length)) return `${name}Swiss needs exactly 8 or 16 teams (has ${ids.length}).`;
    if (ids.length < 2) return `${name}need at least 2 teams.`;
    if (brackets.length > 1 && ids.length < MIN_BRACKET_TEAMS) return `${name}${ids.length} teams. Each bracket needs at least ${MIN_BRACKET_TEAMS}; merge it with a neighbour.`;
    if (format === "groups" && !GROUP_SIZES.includes(ids.length)) return `${name}groups need exactly 8 or 16 teams (has ${ids.length}).`;
    if (format === "double" && (ids.length < DOUBLE_MIN || ids.length > DOUBLE_MAX)) return `${name}double elimination is for ${DOUBLE_MIN} to ${DOUBLE_MAX} teams (has ${ids.length}).`;
  }
  const { out } = await teamIssues(db, t.config, teamIds, members, signups, brackets);
  const bad = [...out.values()].filter((x) => x.issues.length).length;
  if (bad) return `${bad} team(s) still have issues. Fix or drop them first.`;

  const [ratings, order, names] = await Promise.all([getRatings(db, members.map((x) => x.rscId)), tierOrder(db), nameMap(db)]);
  const stmts: D1PreparedStatement[] = [db.prepare("DELETE FROM reports"), db.prepare("DELETE FROM series")];
  // Snapshot name/tier/MMR now: history records the tier at the time of the event.
  stmts.push(...members.map((m) => db.prepare("UPDATE team_members SET snap_name = ?, snap_tier = ?, snap_mmr = ? WHERE team_id = ? AND rsc_id = ?")
    .bind(names.get(m.rscId) ?? null, ratings.get(m.rscId)?.tier ?? null, ratings.get(m.rscId)?.mmr ?? null, m.teamId, m.rscId)));
  let base = 0;
  for (const { b, ids: teamList, format } of plan) {
    // Random seeding (shuffle first so it's also the tiebreak for 1v1).
    let ids = [...teamList];
    for (let i = ids.length - 1; i > 0; i--) {
      const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    if (t.config.teamSize === 1) {
      // 1v1: seed by tier (highest first), then Current MMR, then random.
      const player = new Map(members.filter((x) => x.accepted).map((x) => [x.teamId, x.rscId]));
      const key = (tid: number) => {
        const r = ratings.get(player.get(tid)!);
        const ti = order.findIndex((x) => x.toLowerCase() === (r?.tier ?? "").toLowerCase());
        return { tier: ti < 0 ? 999 : ti, mmr: r?.mmr ?? 0 };
      };
      ids = [...ids].sort((a, c) => key(a).tier - key(c).tier || key(c).mmr - key(a).mmr); // stable: keeps random order on ties
    }
    let specs: SeriesSpec[];
    if (format === "groups") {
      // Balance the groups by team average MMR (shuffled order = draw order and final tiebreak).
      const avg = (tid: number) => {
        const v = members.filter((x) => x.teamId === tid && x.accepted).map((x) => ratings.get(x.rscId)?.mmr ?? 0);
        return v.length ? v.reduce((a, c) => a + c, 0) / v.length : 0;
      };
      const groups = splitGroups(ids.map((id) => ({ id, avg: avg(id) })));
      specs = buildGroups(groups, { group: t.config.groupSeries, early: t.config.bestOf.default, semis: t.config.bestOf.semis, final: t.config.bestOf.final });
      // Draw order within each group is kept via seed for tiebreaks.
      stmts.push(...groups.flatMap((g, gi) => g.map((id, i) => db.prepare("UPDATE teams SET seed = ?, grp = ? WHERE id = ?").bind(i + 1, GROUP_LETTERS[gi], id))));
    } else {
      specs = format === "double" ? buildDoubleElim(ids, t.config.bestOf)
        : format === "swiss" ? buildSwiss(ids, t.config.bestOf.swiss, t.config.bestOf)
        : buildSingleElim(ids, t.config.bestOf);
      stmts.push(...ids.map((id, i) => db.prepare("UPDATE teams SET seed = ?, grp = NULL WHERE id = ?").bind(i + 1, id)));
    }
    stmts.push(db.prepare("UPDATE brackets SET status = 'live', format = ? WHERE id = ?").bind(format, b.id));
    // Insert later series first so next_win references exist (FKs). Ids are offset so brackets don't collide.
    stmts.push(...[...specs].reverse().map((x) => db.prepare(
      "INSERT INTO series (id, round, bracket, slot, team_a, team_b, best_of, status, winner, next_win, next_win_side, next_lose, next_lose_side, grp, bracket_id, fixed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).bind(x.id + base, x.round, x.bracket, x.slot, x.teamA, x.teamB, x.bestOf, x.status, x.winner, x.nextWin === null ? null : x.nextWin + base, x.nextWinSide,
      x.nextLose == null ? null : x.nextLose + base, x.nextLose == null ? null : x.nextLoseSide ?? null, x.grp ?? null, b.id, x.fixed ? 1 : 0)));
    base += Math.max(...specs.map((x) => x.id));
  }
  await batchClearingLobbies(db, stmts); // new series: every old lobby goes, and rooms start again at RSC100
  return null;
}

export async function resetBracket(db: D1Database) {
  await batchClearingLobbies(db, [ // the bracket is rebuilt later: old rooms and passwords must not carry over
    db.prepare("DELETE FROM reports"), db.prepare("DELETE FROM series"),
    db.prepare("DELETE FROM team_subs"), // the bracket restarts: rosters keep any sub, but there's no "before the swap" any more
    db.prepare("UPDATE teams SET seed = NULL, grp = NULL, removed_at = NULL"),
    db.prepare("UPDATE brackets SET status = 'review', format = NULL"),
  ]);
}

// ---------- lobbies ----------

/**
 * Run `stmts` as one atomic batch that first empties the lobbies table (`where` narrows the delete), so rooms start again
 * at RSC100 and no old room or password can be matched to a rebuilt series. Used by go-live, reset to team review,
 * create, clear and Start event. If the table doesn't exist yet (worker deployed before migration 0022) there are no
 * lobbies to clear, so the batch runs without the delete instead of failing. Returns the results of `stmts` only.
 */
export async function batchClearingLobbies(db: D1Database, stmts: D1PreparedStatement[], where = ""): Promise<D1Result[]> {
  try { return (await db.batch([db.prepare(`DELETE FROM lobbies${where}`), ...stmts])).slice(1); }
  catch (e) {
    if (!/no such table: lobbies/i.test(String((e as Error)?.message ?? e))) throw e;
    console.error("lobbies table missing: apply migration 0022", e);
    return db.batch(stmts);
  }
}

/** A random 4-digit passcode, 1000-9999. */
const passcode = () => String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
export interface Lobby { room: string; pass: string }

/**
 * Give every series still to be played (status 'ready': both teams known, no result yet; a disputed report is still 'ready')
 * a lobby: room RSC100, RSC101, … in bracket order, and a random passcode. Series with a removed team are skipped.
 * Called when someone who can see lobbies reads a live bracket, so a lobby appears as soon as a matchup is decided,
 * whatever decided it.
 * Cost: one query to find the missing lobbies, then ONE insert for all of them, however many brackets and series
 * (D1 counts every statement, even inside a batch, toward the Free plan's 50 per request; go-live in a 9-tier event
 * needs dozens of lobbies at once). The insert skips any lobby another request created in the meantime, and numbers
 * the rest from the highest room at that moment, all inside the one statement, so rooms are never handed out twice
 * and stay gap-free. Rooms are also UNIQUE in the table as a backstop.
 * Never throws: a failure (D1 busy, or the table missing because the worker was deployed before migration 0022)
 * is logged and the page simply shows no new lobby until a later read succeeds.
 */
export async function ensureLobbies(db: D1Database) {
  try { await createLobbies(db); }
  catch (e) { console.error("ensureLobbies failed", e); }
}
async function createLobbies(db: D1Database) {
  const { results } = await db.prepare(`SELECT s.id, MIN(s.team_a, s.team_b) AS lo, MAX(s.team_a, s.team_b) AS hi FROM series s
    WHERE s.status = 'ready' AND s.team_a IS NOT NULL AND s.team_b IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.id IN (s.team_a, s.team_b) AND t.removed_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM lobbies l WHERE l.series_id = s.id AND l.team_lo = MIN(s.team_a, s.team_b) AND l.team_hi = MAX(s.team_a, s.team_b))
    ORDER BY s.bracket_id, s.round, s.bracket, s.slot, s.id`).all<{ id: number; lo: number; hi: number }>();
  if (!results.length) return;
  // One bound parameter (a JSON list in bracket order) keeps this inside D1's 100-parameter limit for any number of lobbies.
  const todo = JSON.stringify(results.map((r) => [r.id, r.lo, r.hi, passcode()]));
  await db.prepare(`WITH todo AS (
      SELECT json_extract(j.value, '$[0]') AS sid, json_extract(j.value, '$[1]') AS lo, json_extract(j.value, '$[2]') AS hi,
             json_extract(j.value, '$[3]') AS pass, j.key AS k
      FROM json_each(?) j
      WHERE NOT EXISTS (SELECT 1 FROM lobbies l WHERE l.series_id = json_extract(j.value, '$[0]')
                          AND l.team_lo = json_extract(j.value, '$[1]') AND l.team_hi = json_extract(j.value, '$[2]'))
    )
    INSERT OR IGNORE INTO lobbies (series_id, team_lo, team_hi, room, pass)
    SELECT sid, lo, hi, (SELECT COALESCE(MAX(room), 99) FROM lobbies) + ROW_NUMBER() OVER (ORDER BY k), pass FROM todo ORDER BY k`).bind(todo).run();
}

/**
 * Every current lobby, by series id: one query for all brackets (only the lobby for each series' current pair of teams).
 * Empty on any error. Callers decide who may see which: see bracketView.
 */
export async function readLobbies(db: D1Database): Promise<Map<number, Lobby>> {
  try {
    const { results } = await db.prepare(`SELECT l.series_id, l.room, l.pass FROM lobbies l
      JOIN series s ON s.id = l.series_id AND l.team_lo = MIN(s.team_a, s.team_b) AND l.team_hi = MAX(s.team_a, s.team_b)`).all<{ series_id: number; room: number; pass: string }>();
    return new Map(results.map((r) => [r.series_id, { room: `RSC${r.room}`, pass: r.pass } as Lobby]));
  } catch (e) { console.error("readLobbies failed", e); return new Map(); }
}

/**
 * One team's open series that have a lobby, with room and password. For that team only: put the result in what that
 * team's own player receives (`me`), never in anything shared. Series against a removed team are left out.
 */
export function teamLobbies(series: { id: number; status: string; roundName: string; teamA: { id: number; name: string; removed?: boolean } | null; teamB: { id: number; name: string; removed?: boolean } | null }[], myTeam: number | null, lobbies: Map<number, Lobby> | undefined) {
  if (myTeam === null || !lobbies) return [];
  return series
    .filter((x) => x.status === "ready" && (x.teamA?.id === myTeam || x.teamB?.id === myTeam) && !x.teamA?.removed && !x.teamB?.removed && lobbies.has(x.id))
    .map((x) => ({ seriesId: x.id, roundName: x.roundName, opponent: (x.teamA?.id === myTeam ? x.teamB?.name : x.teamA?.name) ?? "?", ...lobbies.get(x.id)! }));
}

// ---------- read model ----------

/**
 * `staff` adds each dispute's note and each series' lobby: only ever pass it for staff. For anyone else the view holds
 * no lobby at all, so it is safe to send to any viewer; the disputing team's own note is in `mine`.
 */
export async function bracketView(db: D1Database, bid: number, myTeam: number | null, staff = false, allLobbies?: Map<number, Lobby>) {
  const [sr, tr, rr] = await db.batch([
    db.prepare("SELECT * FROM series WHERE bracket_id = ? ORDER BY bracket, round, slot").bind(bid),
    db.prepare("SELECT id, name, seed, grp, removed_at FROM teams WHERE bracket_id = ?").bind(bid),
    db.prepare(`SELECT id, series_id, score_a, score_b, status, reporter_team, dispute_note FROM reports WHERE ${ACTIVE_REPORT}`),
  ]);
  const series = sr.results as SeriesRow[];
  if (!series.length) return null;
  const teams = new Map((tr.results as { id: number; name: string; seed: number | null; grp: string | null; removed_at: string | null }[]).map((t) => [t.id, t]));
  const isGroups = series.some((s) => s.bracket === "G");
  const reports = new Map((rr.results as { id: number; series_id: number; score_a: number; score_b: number; status: string; reporter_team: number; dispute_note: string | null }[]).map((r) => [r.series_id, r]));
  const rounds = Math.max(...series.filter((s) => s.bracket === "W").map((s) => s.round));
  const isDouble = series.some((s) => s.bracket === "GF");
  const isSwiss = series.some((s) => s.bracket === "S");
  // Swiss: each series shows the record pool it was played in (records before that round).
  const swissIds = isSwiss ? [...teams.values()].sort((a, b) => (a.seed ?? 0) - (b.seed ?? 0) || a.id - b.id).map((t) => t.id) : [];
  const poolOf = (s: SeriesRow) => {
    const before = swissRecords(swissIds, series.filter((x) => x.bracket === "S" && x.round < s.round).map(toMatch));
    const r = before.get(s.team_a ?? -1);
    return r ? `${r.w}-${r.l}` : "";
  };
  const lowerRounds = Math.max(0, ...series.filter((s) => s.bracket === "L").map((s) => s.round));
  const nameOf = (s: SeriesRow) =>
    s.bracket === "G" ? `Group ${s.grp} · ${s.round === 4 ? `Tiebreaker ${s.slot + 1}` : `Round ${s.round}`}`
      : s.bracket === "S" ? `Swiss Round ${s.round}`
      : s.bracket === "GF" ? "Grand Final"
      : s.bracket === "L" ? (s.round === lowerRounds ? "Lower Final" : `Lower Round ${s.round}`)
      : isDouble ? `Upper ${roundName(s.round, rounds)}` : roundName(s.round, rounds);
  // In groups the bracket "seed" slot shows the group letter instead.
  const team = (id: number | null) => (id === null ? null : { id, name: teams.get(id)?.name ?? "?", seed: isGroups ? null : teams.get(id)?.seed ?? null, grp: teams.get(id)?.grp ?? null, ...(teams.get(id)?.removed_at ? { removed: true } : {}) });

  // Lobbies (read once for every bracket by the caller) appear in the view for staff only. A team's own lobbies are never
  // part of the view: the caller adds them for that team with teamLobbies() below.
  const lobbies = staff && allLobbies ? allLobbies : new Map<number, Lobby>();
  const view = series.map((s) => {
    const r = reports.get(s.id);
    return {
      id: s.id, round: s.round, bracket: s.bracket, slot: s.slot, grp: s.grp,
      roundName: nameOf(s),
      fixed: !!s.fixed,
      pool: s.bracket === "S" ? poolOf(s) : null,
      // Grand final: side a (upper bracket winner) starts 1-0.
      adv: s.bracket === "GF" ? "a" : null,
      bestOf: s.best_of, status: s.status, teamA: team(s.team_a), teamB: team(s.team_b),
      scoreA: s.score_a, scoreB: s.score_b, winner: s.winner, forfeit: s.forfeit,
      report: r ? { status: r.status, scoreA: r.score_a, scoreB: r.score_b, reporterTeam: r.reporter_team, ...(staff && r.status === "disputed" ? { note: r.dispute_note ?? "" } : {}) } : null,
      ...(staff ? { lobby: lobbies.get(s.id) ?? null } : {}),
    };
  });

  let mine = null;
  if (myTeam !== null) {
    // Groups can have several open series: show the one needing our confirmation, then an unreported one, then the rest.
    const open = view.filter((x) => x.status === "ready" && (x.teamA?.id === myTeam || x.teamB?.id === myTeam));
    const rank = (x: (typeof view)[number]) => (x.report?.status === "pending" && x.report.reporterTeam !== myTeam ? 0 : !x.report ? 1 : 2);
    const s = [...open].sort((x, y) => rank(x) - rank(y) || x.round - y.round)[0];
    if (s) {
      const side: Side = s.teamA?.id === myTeam ? "a" : "b";
      const r = s.report;
      const mineFirst = (a: number, b: number) => (side === "a" ? [a, b] : [b, a]);
      mine = {
        seriesId: s.id, roundName: s.roundName, bestOf: s.bestOf, fixed: s.fixed,
        adv: s.adv === null ? null : s.adv === side ? "us" : "them",
        opponent: side === "a" ? s.teamB!.name : s.teamA!.name,
        // The note goes back only to the team that wrote it (the one that did not report), never to the other team.
        report: r ? { status: r.status, byUs: r.reporterTeam === myTeam, us: mineFirst(r.scoreA, r.scoreB)[0], them: mineFirst(r.scoreA, r.scoreB)[1], ...(r.status === "disputed" && r.reporterTeam !== myTeam ? { note: reports.get(s.id)?.dispute_note ?? "" } : {}) } : null,
      };
    }
  }
  const groups = isGroups
    ? (await groupTables(db, bid)).map((g) => ({ name: g.grp, done: g.done, tie: g.tie, table: g.table.map((r) => ({ ...r, name: teams.get(r.id)?.name ?? "?" })) }))
    : null;
  let swiss = null;
  if (isSwiss) {
    const st = await swissState(db, bid);
    const rules = swissRules(st.ids.length);
    swiss = {
      wins: rules.wins, losses: rules.losses, round: st.round, finished: st.finished,
      table: swissOrder(st.ids, st.rec).map((r) => ({ id: r.id, name: teams.get(r.id)?.name ?? "?", w: r.w, l: r.l, gd: r.gd, buch: r.buch, status: r.status })),
    };
  }
  return { rounds, lowerRounds, double: isDouble, series: view, mine, groups, swiss };
}

// ---------- player endpoints ----------

export const NOTE_MAX = 140;
/** One line, trimmed, at most NOTE_MAX characters (counted as characters, so an emoji is not cut in half). */
export const cleanNote = (v: unknown): string => (typeof v === "string" ? [...v.replace(/\s+/g, " ").trim()].slice(0, NOTE_MAX).join("") : "");


export async function handleSeriesPlayer(req: Request, db: D1Database, rscId: string, path: string): Promise<Response | null> {
  const m = path.match(/^\/api\/series\/(\d+)\/(report|confirm|dispute|retract)$/);
  if (!m || req.method !== "POST") return null;
  const t = await getTournament(db);
  if (!t || t.status !== "live") return json({ error: "The bracket isn't live." }, 400);
  const s = await getSeries(db, Number(m[1]));
  if (!s) return json({ error: "Series not found." }, 404);
  const myTeam = (await db.prepare("SELECT team_id FROM team_members WHERE rsc_id = ? AND accepted = 1").bind(rscId).first<{ team_id: number }>())?.team_id;
  if (!myTeam || (s.team_a !== myTeam && s.team_b !== myTeam)) return json({ error: "You can only report your own series." }, 403);
  if (s.status !== "ready") return json({ error: "This series isn't open for reporting." }, 400);
  const side: Side = s.team_a === myTeam ? "a" : "b";
  const active = await db.prepare(`SELECT id, status, reporter_team FROM reports WHERE series_id = ? AND ${ACTIVE_REPORT}`).bind(s.id).first<{ id: number; status: string; reporter_team: number }>();

  if (m[2] === "report") {
    if (active) return json({ error: active.status === "disputed" ? "This series is disputed. An admin will resolve it." : "A result is already waiting for confirmation." }, 409);
    const body = await readBody<{ us?: number; them?: number }>(req);
    const us = Number(body?.us), them = Number(body?.them);
    const [a, b] = side === "a" ? [us, them] : [them, us];
    if (!scoreOk(s, a, b)) return json({ error: scoreHelp(s) }, 400);
    await db.prepare("INSERT INTO reports (series_id, reported_by, reporter_team, score_a, score_b, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', datetime('now'))")
      .bind(s.id, rscId, myTeam, a, b).run();
    return json({ ok: true });
  }

  if (!active || active.status !== "pending") return json({ error: "No result waiting for confirmation." }, 400);

  if (m[2] === "retract") {
    if (active.reporter_team !== myTeam) return json({ error: "Only the reporting team can retract." }, 403);
    await db.prepare("DELETE FROM reports WHERE id = ?").bind(active.id).run();
    return json({ ok: true });
  }

  if (active.reporter_team === myTeam) return json({ error: "The other team has to confirm." }, 403);
  if (m[2] === "dispute") {
    // Optional short note: a wrong score, or an in-game problem? Older pages send no body, which means no note.
    const note = cleanNote((await readBody<{ note?: unknown }>(req))?.note);
    await db.prepare("UPDATE reports SET status = 'disputed', confirmed_by = ?, dispute_note = ? WHERE id = ?").bind(rscId, note || null, active.id).run();
    return json({ ok: true });
  }
  // confirm
  const rep = await db.prepare("SELECT score_a, score_b FROM reports WHERE id = ?").bind(active.id).first<{ score_a: number; score_b: number }>();
  await db.prepare("UPDATE reports SET status = 'confirmed', confirmed_by = ? WHERE id = ?").bind(rscId, active.id).run();
  await applyResult(db, s, rep!.score_a, rep!.score_b, null);
  await syncCompletion(db);
  await syncArchive(db);
  return json({ ok: true });
}

// ---------- admin endpoints ----------

export async function handleSeriesAdmin(req: Request, db: D1Database, adminDiscordId: string, path: string): Promise<Response | null> {
  const m = path.match(/^\/api\/admin\/series\/(\d+)$/);
  if (!m || req.method !== "POST") return null;
  const t = await getTournament(db);
  if (!t || !["live", "complete"].includes(t.status)) return json({ error: "The bracket isn't live." }, 400);
  const s = await getSeries(db, Number(m[1]));
  if (!s) return json({ error: "Series not found." }, 404);
  if (s.status === "bye") return json({ error: "Byes can't be edited." }, 400);
  if (s.team_a === null || s.team_b === null) return json({ error: "Both teams aren't known yet." }, 400);
  const body = await readBody<{ scoreA?: number; scoreB?: number; forfeit?: Side; clear?: boolean; confirm?: boolean }>(req);
  if (!body) return json({ error: "Invalid JSON" }, 400);

  if (!body.confirm) {
    // Swiss and groups: say what the edit will wipe and let the admin back out. The client repeats the call with confirm: true.
    let nw: number | null | "clear" = null;
    if (body.clear) nw = "clear";
    else if (body.forfeit === "a" || body.forfeit === "b") nw = body.forfeit === "a" ? s.team_b : s.team_a;
    else if (Number.isFinite(Number(body.scoreA)) && Number.isFinite(Number(body.scoreB))) nw = Number(body.scoreA) > Number(body.scoreB) ? s.team_a : s.team_b;
    const impact = await editImpact(db, s, nw);
    if (impact) return json({ error: impact, needsConfirm: true }, 409);
  }

  if (body.clear) {
    if (s.status === "complete") await clearResult(db, s);
    await db.prepare(`UPDATE reports SET status = 'overridden' WHERE series_id = ? AND ${ACTIVE_REPORT}`).bind(s.id).run();
  } else {
    let a: number | null = null, b: number | null = null, ff: Side | null = null;
    if (body.forfeit === "a" || body.forfeit === "b") ff = body.forfeit;
    else {
      a = Number(body.scoreA); b = Number(body.scoreB);
      if (!scoreOk(s, a, b)) return json({ error: scoreHelp(s) }, 400);
    }
    await db.batch([
      db.prepare(`UPDATE reports SET status = 'overridden' WHERE series_id = ? AND ${ACTIVE_REPORT}`).bind(s.id),
      db.prepare("INSERT INTO reports (series_id, reported_by, score_a, score_b, status, created_at) VALUES (?, ?, ?, ?, 'overridden', datetime('now'))")
        .bind(s.id, `admin:${adminDiscordId}`, a ?? -1, b ?? -1),
    ]);
    await applyResult(db, s, a, b, ff);
  }
  await syncCompletion(db);
  await syncArchive(db);
  return json({ ok: true });
}

// ---------- test mode: random results ----------

/** Series played per request: keeps each call well under the Free plan's 50-query limit. */
export const PLAY_CHUNK = 2;

/**
 * Test events only: enter random valid results for ready series, a few per request.
 * "round" plays the earliest round that has ready series; "all" plays whatever is ready. `more` says to call again.
 */
export async function autoPlay(db: D1Database, all: boolean): Promise<{ played: number; done: boolean; more: boolean }> {
  const ready = "status = 'ready' AND team_a IS NOT NULL AND team_b IS NOT NULL";
  const { results } = await db.prepare(`SELECT * FROM series WHERE ${ready}${all ? "" : ` AND round = (SELECT MIN(round) FROM series WHERE ${ready})`} ORDER BY round, id LIMIT ?`).bind(PLAY_CHUNK + 1).all<SeriesRow>();
  const batch = results.slice(0, PLAY_CHUNK);
  const more = results.length > PLAY_CHUNK;
  if (batch.length) {
    // Same as a staff entry: any waiting or disputed player report on these series is superseded.
    await db.prepare(`UPDATE reports SET status = 'overridden' WHERE series_id IN (${batch.map(() => "?").join(",")}) AND ${ACTIVE_REPORT}`).bind(...batch.map((s) => s.id)).run();
  }
  let played = 0;
  const { results: goneRows } = await db.prepare(REMOVED).all<{ id: number }>();
  const gone = new Set(goneRows.map((r) => r.id));
  for (const s of batch) {
    if (gone.has(s.team_a!) || gone.has(s.team_b!)) { await applyResult(db, s, null, null, gone.has(s.team_a!) ? "a" : "b"); played++; continue; }
    const ok: [number, number][] = [];
    for (let a = 0; a <= 7; a++) for (let b = 0; b <= 7; b++) if (a !== b && scoreOk(s, a, b)) ok.push([a, b]);
    if (!ok.length) continue;
    const [a, b] = ok[Math.floor(Math.random() * ok.length)];
    await applyResult(db, s, a, b, null);
    played++;
  }
  if (played) await syncCompletion(db);
  const t = await db.prepare("SELECT status FROM tournament WHERE id = 1").first<{ status: string }>();
  return { played, done: t?.status === "complete", more };
}
