// Team review: splitting into brackets, building solo teams once signups close, and admin swaps/subs/merges before the bracket starts.
import { balance, teamNames } from "./balance";
import { json, readBody } from "./http";
import { getRatings, nameMap } from "./sheets";
import { autoGroup, bracketName, MIN_BRACKET_TEAMS, offeredKeys, type KeyCount } from "./split";
import { entryPlacement, getTournament, loadBrackets, tierOrder, type BracketRow, type TournamentRow } from "./tournament";

// Players on a premade (non-generated) team. They're never auto-balanced.
const PREMADE = "SELECT tm.rsc_id FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.generated = 0 AND tm.accepted = 1";

/** Who's in play at review, and the bracket level ("key") each solo and premade team plays at. */
async function entries(db: D1Database, t: TournamentRow) {
  const [sr, pr] = await db.batch([
    db.prepare(`SELECT rsc_id FROM signups WHERE status IN ('signed_up','waitlist') AND rsc_id NOT IN (${PREMADE}) ORDER BY created_at, rowid`),
    db.prepare("SELECT t.id AS teamId, tm.rsc_id AS rscId FROM teams t JOIN team_members tm ON tm.team_id = t.id AND tm.accepted = 1 WHERE t.generated = 0 ORDER BY t.id"),
  ]);
  const soloIds = (sr.results as { rsc_id: string }[]).map((r) => r.rsc_id);
  const pm = pr.results as { teamId: number; rscId: string }[];
  const [ratings, order] = await Promise.all([getRatings(db, [...soloIds, ...pm.map((x) => x.rscId)]), tierOrder(db)]);
  const tier = (id: string) => ratings.get(id)?.tier ?? null;
  const solos = soloIds.map((id) => ({ id, mmr: ratings.get(id)?.mmr ?? null, key: entryPlacement(order, t.config, [tier(id)]).assigned }));
  const premade = [...new Set(pm.map((x) => x.teamId))].map((teamId) => ({
    teamId, key: entryPlacement(order, t.config, pm.filter((x) => x.teamId === teamId).map((x) => tier(x.rscId))).assigned,
  }));
  const counts = new Map<string, KeyCount>();
  const bump = (k: string | null, f: keyof KeyCount) => { if (k === null) return; const c = counts.get(k) ?? { premade: 0, solos: 0 }; c[f]++; counts.set(k, c); };
  solos.forEach((s) => bump(s.key, "solos"));
  premade.forEach((p) => bump(p.key, "premade"));
  return { order, solos, premade, counts, offered: offeredKeys(t.config.split, order, t.config.offered) };
}

const inBracket = (b: BracketRow, key: string | null) => key !== null && (b.keys.includes(key) || b.keys.includes("all"));

/**
 * Auto-build teams from signed-up solos, per bracket (all brackets, or just `only`). Premade teams are untouched.
 * Solos left over (count trim, cap) or with no bracket go to the waitlist.
 */
async function runBalance(db: D1Database, t: TournamentRow, only: number[] | null = null) {
  const all = await loadBrackets(db);
  const targets = only ? all.filter((b) => only.includes(b.id)) : all;
  const e = await entries(db, t);
  const size = t.config.teamSize;
  const ids = targets.map((b) => b.id);
  const ph = ids.map(() => "?").join(",") || "NULL";
  const { results: keep } = await db.prepare(`SELECT name FROM teams WHERE NOT (generated = 1 AND bracket_id IN (${ph}))`).bind(...ids).all<{ name: string }>();
  const taken = keep.map((x) => x.name);
  const pn = size === 1 ? await nameMap(db) : null;
  let next = (await db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM teams").first<{ m: number }>())!.m + 1;

  const stmts: D1PreparedStatement[] = [
    db.prepare(`DELETE FROM team_members WHERE team_id IN (SELECT id FROM teams WHERE generated = 1 AND bracket_id IN (${ph}))`).bind(...ids),
    db.prepare(`DELETE FROM teams WHERE generated = 1 AND bracket_id IN (${ph})`).bind(...ids),
  ];
  const waitlist: string[] = [];
  for (const b of targets) {
    const pool = e.solos.filter((s) => inBracket(b, s.key));
    let teams: string[][], names: string[];
    if (size === 1) {
      // 1v1: every signed-up player is their own entry, named after themselves.
      teams = pool.map((s) => [s.id]);
      names = pool.map((s) => pn!.get(s.id) ?? s.id);
    } else {
      const res = balance(pool.map((s, i) => ({ rscId: s.id, mmr: s.mmr, order: i })), t.config.mmrCap, size);
      teams = res.teams;
      waitlist.push(...res.waitlist);
      names = teamNames(teams.length, taken);
      taken.push(...names);
    }
    teams.forEach((team, i) => {
      const tid = next++;
      stmts.push(db.prepare("INSERT INTO teams (id, name, generated, bracket_id) VALUES (?, ?, 1, ?)").bind(tid, names[i], b.id));
      for (const id of team) {
        stmts.push(db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted) VALUES (?, ?, 1)").bind(tid, id));
        stmts.push(db.prepare("UPDATE signups SET status = 'signed_up' WHERE rsc_id = ?").bind(id));
      }
    });
  }
  // A full rebalance also waitlists solos that have no bracket at all (e.g. tier unknown).
  if (!only) waitlist.push(...e.solos.filter((s) => !all.some((b) => inBracket(b, s.key))).map((s) => s.id));
  for (const id of waitlist) stmts.push(db.prepare("UPDATE signups SET status = 'waitlist' WHERE rsc_id = ?").bind(id));
  await db.batch(stmts);
}

/**
 * Rebalance affected teams only: auto-balanced teams that lost a player are topped up from unplaced solos and the waitlist,
 * and new solos form new teams. Teams that are still whole keep their players. Premade teams are never touched.
 * If there aren't enough free players to fill every short team, the smallest short team is broken up to fill the others.
 */
export async function fixAffected(db: D1Database, t: TournamentRow, only: number[] | null = null) {
  const all = await loadBrackets(db);
  const targets = only ? all.filter((b) => only.includes(b.id)) : all;
  const e = await entries(db, t);
  const size = t.config.teamSize, cap = t.config.mmrCap;
  const { results: rows } = await db.prepare("SELECT tm.team_id AS teamId, tm.rsc_id AS rscId, t.bracket_id AS bracketId FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.accepted = 1 AND t.generated = 1").all<{ teamId: number; rscId: string; bracketId: number | null }>();
  const { results: placed } = await db.prepare("SELECT rsc_id FROM team_members WHERE accepted = 1").all<{ rsc_id: string }>();
  const onTeam = new Set(placed.map((r) => r.rsc_id));
  const mmr = new Map(e.solos.map((s) => [s.id, s.mmr ?? 0]));
  const { results: nameRows } = await db.prepare("SELECT name FROM teams").all<{ name: string }>();
  const taken = nameRows.map((x) => x.name);
  const pn = size === 1 ? await nameMap(db) : null;
  let next = (await db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM teams").first<{ m: number }>())!.m + 1;
  const stmts: D1PreparedStatement[] = [];
  const out = { filled: 0, merged: 0, newTeams: 0, waitlisted: 0 };
  const place = (tid: number, id: string) => {
    stmts.push(db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted) VALUES (?, ?, 1)").bind(tid, id), db.prepare("UPDATE signups SET status = 'signed_up' WHERE rsc_id = ?").bind(id));
  };
  for (const b of targets) {
    let free = e.solos.filter((s) => inBracket(b, s.key) && !onTeam.has(s.id)).map((s) => s.id);
    if (size === 1) {
      for (const id of free) { const tid = next++; stmts.push(db.prepare("INSERT INTO teams (id, name, generated, bracket_id) VALUES (?, ?, 1, ?)").bind(tid, pn!.get(id) ?? id, b.id)); place(tid, id); out.newTeams++; }
      continue;
    }
    const teams = [...new Set(rows.filter((r) => r.bracketId === b.id).map((r) => r.teamId))].map((id) => ({ id, ms: rows.filter((r) => r.teamId === id).map((r) => r.rscId) }));
    const whole = teams.filter((x) => x.ms.length >= size);
    let short = teams.filter((x) => x.ms.length < size).sort((x, y) => y.ms.length - x.ms.length);
    // Not enough free players for every gap: break up the smallest short team.
    const need = () => short.reduce((n, x) => n + size - x.ms.length, 0);
    while (short.length && free.length < need()) {
      const gone = short.pop()!;
      free = [...free, ...gone.ms];
      stmts.push(db.prepare("DELETE FROM team_members WHERE team_id = ?").bind(gone.id), db.prepare("DELETE FROM teams WHERE id = ?").bind(gone.id));
      out.merged++;
    }
    // Top up each short team with the free player that brings it closest to the bracket's average.
    const pool = whole.length ? whole.flatMap((x) => x.ms) : [...free, ...short.flatMap((x) => x.ms)];
    const avg = pool.length ? pool.reduce((s, id) => s + (mmr.get(id) ?? 0), 0) / pool.length : 0;
    for (const x of short) {
      let total = x.ms.reduce((s, id) => s + (mmr.get(id) ?? 0), 0);
      while (x.ms.length < size && free.length) {
        const ok = free.filter((id) => cap === null || total + (mmr.get(id) ?? 0) <= cap);
        const pick = (ok.length ? ok : free).reduce((best, id) => (Math.abs(total + (mmr.get(id) ?? 0) - avg * (x.ms.length + 1)) < Math.abs(total + (mmr.get(best) ?? 0) - avg * (x.ms.length + 1)) ? id : best));
        free = free.filter((id) => id !== pick);
        x.ms.push(pick); total += mmr.get(pick) ?? 0;
        place(x.id, pick); out.filled++;
      }
    }
    // Whatever is left: new teams if there are enough, the rest wait.
    if (free.length >= size) {
      const res = balance(free.map((id, i) => ({ rscId: id, mmr: mmr.get(id) ?? null, order: i })), cap, size);
      const names = teamNames(res.teams.length, taken);
      taken.push(...names);
      res.teams.forEach((team, i) => { const tid = next++; stmts.push(db.prepare("INSERT INTO teams (id, name, generated, bracket_id) VALUES (?, ?, 1, ?)").bind(tid, names[i], b.id)); team.forEach((id) => place(tid, id)); out.newTeams++; });
      free = res.waitlist;
    }
    for (const id of free) { stmts.push(db.prepare("UPDATE signups SET status = 'waitlist' WHERE rsc_id = ?").bind(id)); out.waitlisted++; }
  }
  if (stmts.length) await db.batch(stmts);
  return out;
}

/** Replace all brackets with `groups` (or the automatic grouping), place premade teams, then balance solos. */
async function rebuildBrackets(db: D1Database, t: TournamentRow, groups: string[][] | null) {
  const e = await entries(db, t);
  const g = groups ?? autoGroup(e.offered, e.counts, t.config.teamSize);
  const rows: BracketRow[] = g.map((keys, i) => ({ id: i + 1, pos: i, name: bracketName(t.config.split, keys), keys, format: null, status: "review" }));
  const stmts: D1PreparedStatement[] = [
    db.prepare("DELETE FROM team_members WHERE team_id IN (SELECT id FROM teams WHERE generated = 1)"),
    db.prepare("DELETE FROM teams WHERE generated = 1"),
    db.prepare("UPDATE teams SET bracket_id = NULL"),
    db.prepare("DELETE FROM brackets"),
    ...rows.map((b) => db.prepare("INSERT INTO brackets (id, pos, name, keys) VALUES (?, ?, ?, ?)").bind(b.id, b.pos, b.name, JSON.stringify(b.keys))),
  ];
  // Premade teams with no bracket for their level (tier unknown) go in the top bracket, where they show as an issue.
  for (const p of e.premade) stmts.push(db.prepare("UPDATE teams SET bracket_id = ? WHERE id = ?").bind((rows.find((b) => inBracket(b, p.key)) ?? rows[0])?.id ?? null, p.teamId));
  await db.batch(stmts);
  await runBalance(db, t);
}

/** signups closed → team_review. Everyone signed up is in (no check-in); staff remove no-shows. */
export async function prepareReview(db: D1Database, t: TournamentRow) {
  // Fetch ratings first so a sheet outage fails before anything is changed.
  await getRatings(db, []);
  // Invites nobody accepted are dropped now; that team shows as short.
  await db.prepare("DELETE FROM team_members WHERE accepted = 0").run();
  await rebuildBrackets(db, t, null);
}

/** team_review → signups closed: removes brackets and auto-generated teams (premade teams stay). Players staff dropped stay dropped. */
export async function undoReview(db: D1Database, t: TournamentRow) {
  const stmts = [db.prepare("UPDATE teams SET bracket_id = NULL"), db.prepare("DELETE FROM brackets")];
  if (t.config.signupType !== "team") {
    stmts.push(
      db.prepare("DELETE FROM team_members WHERE team_id IN (SELECT id FROM teams WHERE generated = 1)"),
      db.prepare("DELETE FROM teams WHERE generated = 1"),
      db.prepare("UPDATE signups SET status = 'signed_up' WHERE status = 'waitlist'"),
    );
  }
  await db.batch(stmts);
}

async function teamOf(db: D1Database, rscId: string) {
  return (await db.prepare("SELECT team_id FROM team_members WHERE rsc_id = ? AND accepted = 1").bind(rscId).first<{ team_id: number }>())?.team_id ?? null;
}

const recordsDown = () => json({ error: "Player records unavailable. Try again shortly." }, 503);

export async function handleReviewAdmin(req: Request, db: D1Database, path: string): Promise<Response | null> {
  if (!path.startsWith("/api/admin/review/")) return null;
  const t = await getTournament(db);
  if (!t || t.status !== "team_review") return json({ error: "Only available during team review." }, 400);

  // ----- brackets: merge with a neighbour, split back into levels, or redo the automatic grouping -----
  if (path === "/api/admin/review/brackets/auto" && req.method === "POST") {
    try { await rebuildBrackets(db, t, null); } catch { return recordsDown(); }
    return json({ ok: true });
  }
  const bm = path.match(/^\/api\/admin\/review\/brackets\/(\d+)\/(merge|split)$/);
  if (bm && req.method === "POST") {
    const brackets = await loadBrackets(db);
    const i = brackets.findIndex((b) => b.id === Number(bm[1]));
    if (i < 0) return json({ error: "Bracket not found." }, 404);
    const b = brackets[i];
    try {
      if (bm[2] === "merge") {
        const dir = (await readBody<{ dir?: string }>(req))?.dir;
        const j = dir === "up" ? i - 1 : dir === "down" ? i + 1 : -1;
        if (j < 0 || j >= brackets.length) return json({ error: dir === "up" || dir === "down" ? "There's no bracket on that side." : "Pick up or down." }, 400);
        const [hi, lo] = i < j ? [b, brackets[j]] : [brackets[j], b];
        const keys = [...hi.keys, ...lo.keys];
        // Premade teams move over as they are; solos from both are rebalanced together.
        await db.batch([
          db.prepare("UPDATE teams SET bracket_id = ? WHERE bracket_id = ?").bind(hi.id, lo.id),
          db.prepare("UPDATE brackets SET keys = ?, name = ? WHERE id = ?").bind(JSON.stringify(keys), bracketName(t.config.split, keys), hi.id),
          db.prepare("DELETE FROM brackets WHERE id = ?").bind(lo.id),
          ...brackets.filter((x) => x.id !== lo.id).map((x, n) => db.prepare("UPDATE brackets SET pos = ? WHERE id = ?").bind(n, x.id)),
        ]);
        await runBalance(db, t, [hi.id]);
      } else {
        if (b.keys.length < 2) return json({ error: "That bracket is a single level already." }, 400);
        const e = await entries(db, t);
        let next = Math.max(...brackets.map((x) => x.id)) + 1;
        const parts: BracketRow[] = b.keys.map((k, n) => ({ ...b, id: n === 0 ? b.id : next++, keys: [k], name: bracketName(t.config.split, [k]) }));
        const order = [...brackets.slice(0, i), ...parts, ...brackets.slice(i + 1)];
        const stmts: D1PreparedStatement[] = [
          db.prepare("UPDATE brackets SET keys = ?, name = ? WHERE id = ?").bind(JSON.stringify(parts[0].keys), parts[0].name, b.id),
          ...parts.slice(1).map((p) => db.prepare("INSERT INTO brackets (id, pos, name, keys) VALUES (?, 0, ?, ?)").bind(p.id, p.name, JSON.stringify(p.keys))),
        ];
        stmts.push(...order.map((x, n) => db.prepare("UPDATE brackets SET pos = ? WHERE id = ?").bind(n, x.id)));
        // Premade teams in the old bracket go to the part for their level.
        const { results: inB } = await db.prepare("SELECT id FROM teams WHERE generated = 0 AND bracket_id = ?").bind(b.id).all<{ id: number }>();
        for (const { id } of inB) {
          const key = e.premade.find((p) => p.teamId === id)?.key ?? null;
          stmts.push(db.prepare("UPDATE teams SET bracket_id = ? WHERE id = ?").bind((parts.find((p) => inBracket(p, key)) ?? parts[0]).id, id));
        }
        await db.batch(stmts);
        await runBalance(db, t, parts.map((p) => p.id));
      }
    } catch { return recordsDown(); }
    return json({ ok: true });
  }

  if (path === "/api/admin/review/fix" && req.method === "POST") {
    if (t.config.signupType === "team") return json({ error: "Only for solo or mixed tournaments. Use Place to fill a full team." }, 400);
    const bid = (await readBody<{ bracketId?: number }>(req))?.bracketId;
    try { return json({ ok: true, ...(await fixAffected(db, t, bid ? [Number(bid)] : null)) }); } catch { return recordsDown(); }
  }

  if (path === "/api/admin/review/rebalance" && req.method === "POST") {
    if (t.config.signupType === "team") return json({ error: "Only for solo or mixed tournaments." }, 400);
    const bid = (await readBody<{ bracketId?: number }>(req))?.bracketId;
    try { await runBalance(db, t, bid ? [Number(bid)] : null); } catch { return recordsDown(); }
    return json({ ok: true });
  }

  // Swap two players. Both on teams → trade places. One on a team, other off → they trade (off player joins, team player benched).
  if (path === "/api/admin/review/swap" && req.method === "POST") {
    const b = await readBody<{ a?: string; b?: string }>(req);
    const a = String(b?.a ?? ""), c = String(b?.b ?? "");
    if (!a || !c || a === c) return json({ error: "Pick two different players." }, 400);
    const [ta, tc] = [await teamOf(db, a), await teamOf(db, c)];
    if (ta === null && tc === null) return json({ error: "At least one player must be on a team." }, 400);
    if (ta !== null && ta === tc) return json({ error: "They're on the same team." }, 400);
    if (ta !== null && tc !== null) {
      await db.batch([
        db.prepare("UPDATE team_members SET team_id = ? WHERE rsc_id = ? AND team_id = ?").bind(tc, a, ta),
        db.prepare("UPDATE team_members SET team_id = ? WHERE rsc_id = ? AND team_id = ?").bind(ta, c, tc),
      ]);
      return json({ ok: true });
    }
    const [onTeam, off, tid] = ta !== null ? [a, c, ta] : [c, a, tc!];
    if (!(await db.prepare("SELECT 1 FROM signups WHERE rsc_id = ?").bind(off).first())) return json({ error: "The other player isn't signed up. Use Place instead." }, 400);
    await db.batch([
      db.prepare("DELETE FROM team_members WHERE rsc_id = ? AND team_id = ?").bind(onTeam, tid),
      db.prepare("UPDATE signups SET status = 'waitlist' WHERE rsc_id = ?").bind(onTeam),
      db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted) VALUES (?, ?, 1)").bind(tid, off),
      db.prepare("UPDATE signups SET status = 'signed_up' WHERE rsc_id = ?").bind(off),
      db.prepare("DELETE FROM team_members WHERE rsc_id = ? AND accepted = 0").bind(off),
    ]);
    return json({ ok: true });
  }

  // Bench a team player → waitlist.
  if (path === "/api/admin/review/bench" && req.method === "POST") {
    const id = String((await readBody<{ rscId?: string }>(req))?.rscId ?? "");
    const tid = await teamOf(db, id);
    if (tid === null) return json({ error: "That player isn't on a team." }, 400);
    await db.batch([
      db.prepare("DELETE FROM team_members WHERE rsc_id = ? AND team_id = ?").bind(id, tid),
      db.prepare("UPDATE signups SET status = 'waitlist' WHERE rsc_id = ?").bind(id),
    ]);
    return json({ ok: true });
  }

  // Place a waitlisted/dropped player, or any linked player (admin sub), onto a team with an open spot.
  if (path === "/api/admin/review/place" && req.method === "POST") {
    const body = await readBody<{ rscId?: string; teamId?: number }>(req);
    const id = String(body?.rscId ?? "").trim();
    const tid = Number(body?.teamId);
    if (!(await db.prepare("SELECT 1 FROM teams WHERE id = ?").bind(tid).first())) return json({ error: "Team not found." }, 404);
    if ((await teamOf(db, id)) !== null) return json({ error: "That player is already on a team. Use Swap." }, 400);
    const n = await db.prepare("SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND accepted = 1").bind(tid).first<{ n: number }>();
    if ((n?.n ?? 0) >= t.config.teamSize) return json({ error: "That team is full. Bench someone first, or use Swap." }, 400);
    if (!(await db.prepare("SELECT 1 FROM links WHERE rsc_id = ?").bind(id).first())) return json({ error: "That player hasn't linked their account." }, 400);
    await db.batch([
      // Admin sub counts as present: checked in.
      db.prepare("INSERT INTO signups (rsc_id, status, checked_in) VALUES (?, 'signed_up', 1) ON CONFLICT(rsc_id) DO UPDATE SET status = 'signed_up', checked_in = 1").bind(id),
      db.prepare("DELETE FROM team_members WHERE rsc_id = ? AND accepted = 0").bind(id),
      db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted) VALUES (?, ?, 1)").bind(tid, id),
    ]);
    // Team now full → clear its leftover pending invites.
    if ((n?.n ?? 0) + 1 >= t.config.teamSize) await db.prepare("DELETE FROM team_members WHERE team_id = ? AND accepted = 0").bind(tid).run();
    return json({ ok: true });
  }

  const drop = path.match(/^\/api\/admin\/review\/teams\/(\d+)$/);
  if (drop && req.method === "DELETE") {
    const tid = Number(drop[1]);
    await db.batch([
      db.prepare("UPDATE signups SET status = 'dropped' WHERE rsc_id IN (SELECT rsc_id FROM team_members WHERE team_id = ? AND accepted = 1)").bind(tid),
      db.prepare("DELETE FROM team_members WHERE team_id = ?").bind(tid),
      db.prepare("DELETE FROM teams WHERE id = ?").bind(tid),
    ]);
    return json({ ok: true });
  }

  return json({ error: "Not found" }, 404);
}

