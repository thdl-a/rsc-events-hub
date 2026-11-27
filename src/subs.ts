// Mid-event substitutions: while the bracket is live, staff replace one player on a team with another.
// The team keeps its id, name, seed and results; only the roster changes. Every swap is logged in team_subs so the
// archived event can mark the sub and still credit the player who left if the team had already played.

import { json, readBody } from "./http";
import { getRatings, nameMap } from "./sheets";
import { getTournament, loadBrackets, loadState, teamIssues } from "./tournament";

const SUB_PATH = /^\/api\/admin\/teams\/(\d+)\/sub$/;

export const isSubPath = (path: string) => SUB_PATH.test(path);

/** Team id from a sub request path (for the member self-check and the audit log). */
export const subTeamId = (path: string) => Number(path.match(SUB_PATH)?.[1] ?? NaN);

/** POST /api/admin/teams/:id/sub { outRsc, inRsc, confirm? } */
export async function handleSubAdmin(req: Request, db: D1Database, path: string): Promise<Response | null> {
  const m = path.match(SUB_PATH);
  if (!m || req.method !== "POST") return null;
  const t = await getTournament(db);
  if (!t || t.status !== "live") return json({ error: "Substitutions are for a live bracket. Before that, use the team review tools." }, 400);
  if (t.config.teamSize === 1) return json({ error: "1v1 events have no substitutions: a different player is a different entry." }, 400);
  const teamId = Number(m[1]);
  const body = await readBody<{ outRsc?: string; inRsc?: string; confirm?: boolean }>(req);
  const out = String(body?.outRsc ?? "").trim();
  const inn = String(body?.inRsc ?? "").trim().toUpperCase();
  if (!out || !(t.config.test ? /^(RSC|TEST)\d+$/ : /^RSC\d+$/).test(inn)) return json({ error: "Pick the player to replace and enter the sub's RSC ID (like RSC001234)." }, 400);

  const team = await db.prepare("SELECT t.id, t.name, t.bracket_id AS bracketId, b.status AS bracketStatus FROM teams t LEFT JOIN brackets b ON b.id = t.bracket_id WHERE t.id = ?")
    .bind(teamId).first<{ id: number; name: string; bracketId: number | null; bracketStatus: string | null }>();
  if (!team || team.bracketId === null) return json({ error: "Team not found." }, 404);
  if (team.bracketStatus === "complete") return json({ error: "That team's bracket is finished." }, 400);
  const { signups, members } = await loadState(db);
  const roster = members.filter((x) => x.teamId === teamId && x.accepted);
  if (!roster.some((x) => x.rscId === out)) return json({ error: "That player isn't on this team." }, 400);
  if (out === inn) return json({ error: "That's the same player." }, 400);
  const elsewhere = members.find((x) => x.rscId === inn && x.accepted);
  const left = await db.prepare("SELECT t.name FROM team_subs s JOIN teams t ON t.id = s.team_id WHERE s.out_rsc = ? AND s.team_id != ? LIMIT 1").bind(inn, teamId).first<{ name: string }>();
  if (left) return json({ error: `That player was subbed out of ${left.name} in this event, so they can only go back to that team.` }, 400);
  if (elsewhere) return json({ error: elsewhere.teamId === teamId ? "The sub is already on this team." : `The sub is already on ${elsewhere.teamName}. A player can only be on one team.` }, 400);

  // The sub must be a real RSC player with a rating (needed for the history snapshot).
  let ratings, names;
  try { [ratings, names] = await Promise.all([getRatings(db, [inn, out]), nameMap(db)]); }
  catch { return json({ error: "Player records unavailable. Try again shortly." }, 503); }
  const r = ratings.get(inn)!;
  if (!names.has(inn) && r.source === "none") return json({ error: `${inn} isn't in the RSC player records.` }, 400);
  if (r.mmr === null) return json({ error: `${names.get(inn) ?? inn} has no MMR on record. Add an MMR override first (Players tab).` }, 400);

  // Would the new roster break the event's rules (tier limit, bracket level, MMR cap)? Same checks as team review.
  if (!body?.confirm) {
    const after = members.map((x) => (x.teamId === teamId && x.rscId === out ? { ...x, rscId: inn } : x));
    const sAfter = [...signups.filter((s) => s.rscId !== inn), { rscId: inn, status: "signed_up", checkedIn: 1, createdAt: "" }];
    try {
      const { out: issues } = await teamIssues(db, t.config, [teamId], after, sAfter, await loadBrackets(db));
      const list = issues.get(teamId)?.issues ?? [];
      if (list.length) return json({ error: `With this sub, ${team.name} would break the event rules: ${list.join("; ")}.`, needsConfirm: true }, 409);
    } catch { return json({ error: "Player records unavailable. Try again shortly." }, 503); }
  }

  const old = await db.prepare("SELECT snap_name, snap_tier, snap_mmr FROM team_members WHERE team_id = ? AND rsc_id = ?").bind(teamId, out)
    .first<{ snap_name: string | null; snap_tier: string | null; snap_mmr: number | null }>();
  const played = (await db.prepare("SELECT COUNT(*) AS n FROM series WHERE status = 'complete' AND winner IS NOT NULL AND ? IN (team_a, team_b)").bind(teamId).first<{ n: number }>())?.n ?? 0;
  await db.batch([
    db.prepare("INSERT INTO team_subs (team_id, out_rsc, out_name, out_tier, out_mmr, in_rsc, played) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(teamId, out, old?.snap_name ?? names.get(out) ?? null, old?.snap_tier ?? ratings.get(out)?.tier ?? null, old?.snap_mmr ?? ratings.get(out)?.mmr ?? null, inn, played),
    db.prepare("DELETE FROM team_members WHERE team_id = ? AND rsc_id = ?").bind(teamId, out),
    db.prepare("DELETE FROM team_members WHERE rsc_id = ? AND accepted = 0").bind(inn), // stale invites
    // The sub takes the spot, with today's name/tier/MMR as their history snapshot.
    db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted, snap_name, snap_tier, snap_mmr) VALUES (?, ?, 1, ?, ?, ?)")
      .bind(teamId, inn, names.get(inn) ?? null, r.tier, r.mmr),
    db.prepare("UPDATE signups SET status = 'dropped' WHERE rsc_id = ?").bind(out),
    db.prepare("INSERT INTO signups (rsc_id, status, checked_in) VALUES (?, 'signed_up', 1) ON CONFLICT(rsc_id) DO UPDATE SET status = 'signed_up', checked_in = 1").bind(inn),
  ]);
  return json({ ok: true, team: team.name, out: names.get(out) ?? out, in: names.get(inn) ?? inn });
}

/** Subs per team for the live view: [{ teamId, out, in }] with names. */
export async function subsByTeam(db: D1Database, nm: (id: string) => string) {
  const { results } = await db.prepare("SELECT team_id, out_rsc, out_name, in_rsc FROM team_subs ORDER BY id").all<{ team_id: number; out_rsc: string; out_name: string | null; in_rsc: string }>();
  const by = new Map<number, { out: string; in: string }[]>();
  for (const s of results) (by.get(s.team_id) ?? by.set(s.team_id, []).get(s.team_id)!).push({ out: s.out_name ?? nm(s.out_rsc), in: nm(s.in_rsc) });
  return by;
}
