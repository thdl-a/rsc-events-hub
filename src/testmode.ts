// Test mode: a dry-run event with made-up players, so staff can try every format and team size without Discord sign-ins.
// Test events are forced Unofficial, never archived, and "Clear" removes the made-up players with them.
import { json, readBody } from "./http";
import { getTournament, tierOrder, PRE_REVIEW } from "./tournament";
import { autoPlay } from "./series";
import { teamNames } from "./names";
import { keyOf, offeredKeys } from "./split";

export const TEST_DISCORD_PREFIX = "997000000000000"; // reserved range for made-up accounts

/** Wipe every trace of made-up players (used when a test event is cleared). */
export const testCleanup = (db: D1Database): D1PreparedStatement[] => [
  db.prepare("DELETE FROM links WHERE linked_by = 'test' OR rsc_id IN (SELECT rsc_id FROM test_players)"),
  db.prepare("DELETE FROM test_players"),
];

const pad = (n: number) => String(n).padStart(3, "0");

export async function handleTestAdmin(req: Request, db: D1Database, path: string): Promise<Response | null> {
  if (!path.startsWith("/api/admin/test/") || req.method !== "POST") return null;
  const t = await getTournament(db);
  if (!t || !t.config.test) return json({ error: "Test mode is only available on a test event." }, 400);

  if (path === "/api/admin/test/players") {
    if (!PRE_REVIEW.includes(t.status) || t.status === "draft") return json({ error: "Add test players while signups are open or closed (before team review)." }, 400);
    const body = await readBody<{ count?: number; teams?: boolean }>(req);
    const size = t.config.teamSize;
    const premade = size > 1 && (t.config.signupType === "team" || (t.config.signupType === "mixed" && body?.teams === true));
    let count = Math.floor(Number(body?.count));
    if (!Number.isFinite(count) || count < 1 || count > 128) return json({ error: "Enter a number of players from 1 to 128." }, 400);
    if (premade) count = Math.floor(count / size) * size;
    if (count < 1) return json({ error: `Add at least ${size} players to make a team.` }, 400);
    const order = await tierOrder(db);
    if (!order.length) return json({ error: "Set the tier order first (test players use your real tiers). An Admin sets it on the Admin tab." }, 400);

    const have = (await db.prepare("SELECT COUNT(*) AS n FROM test_players").first<{ n: number }>())!.n;
    if (have + count > 200) return json({ error: "Up to 200 test players at a time." }, 400);
    // Tiers that can legally play: at or below the event's tier, and inside an offered bracket level for split events.
    const floor = t.config.tier ? order.findIndex((x) => x.toLowerCase() === t.config.tier!.toLowerCase()) : 0;
    const offered = t.config.split !== "none" ? offeredKeys(t.config.split, order, t.config.offered) : null;
    const allowed = order.filter((x, i) => i >= Math.max(floor, 0) && (!offered || offered.includes(keyOf(t.config.split, order, x) ?? "")));
    const pool = allowed.length ? allowed : order;
    const band = 1000 / order.length;
    const mk = (i: number) => {
      const tier = pool[Math.floor(Math.random() * pool.length)];
      const idx = order.indexOf(tier);
      const mmr = Math.round(1800 - idx * band - Math.random() * band);
      return { rsc: "TEST" + pad(have + i + 1), name: "Test Player " + pad(have + i + 1), tier, mmr, discord: TEST_DISCORD_PREFIX + pad(have + i + 1) };
    };
    const ps = Array.from({ length: count }, (_, i) => mk(i));
    const stmts: D1PreparedStatement[] = [];
    for (const p of ps) {
      stmts.push(
        db.prepare("INSERT INTO test_players (rsc_id, name, mmr, tier) VALUES (?, ?, ?, ?)").bind(p.rsc, p.name, p.mmr, p.tier),
        db.prepare("INSERT INTO links (discord_id, rsc_id, linked_by) VALUES (?, ?, 'test')").bind(p.discord, p.rsc),
        db.prepare("INSERT INTO signups (rsc_id, status, checked_in) VALUES (?, 'signed_up', 1)").bind(p.rsc),
      );
    }
    if (premade) {
      // Everything goes in one batch (explicit team ids), so a double click or a failure leaves nothing half-made.
      const taken = ((await db.prepare("SELECT name FROM teams").all<{ name: string }>()).results).map((x) => x.name);
      const names = teamNames(count / size, taken);
      const base = (await db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM teams").first<{ m: number }>())!.m;
      for (let k = 0; k < count / size; k++) {
        stmts.push(db.prepare("INSERT INTO teams (id, name, generated) VALUES (?, ?, 0)").bind(base + k + 1, names[k]));
        for (const p of ps.slice(k * size, (k + 1) * size)) stmts.push(db.prepare("INSERT INTO team_members (team_id, rsc_id, accepted) VALUES (?, ?, 1)").bind(base + k + 1, p.rsc));
      }
    }
    try { await db.batch(stmts); } catch { return json({ error: "Couldn't add the players (is another add still running?). Try again." }, 409); }
    return json({ ok: true, added: count, teams: premade ? count / size : 0 });
  }

  if (path === "/api/admin/test/play") {
    if (t.status !== "live") return json({ error: "The bracket isn't live." }, 400);
    const body = await readBody<{ all?: boolean }>(req);
    return json({ ok: true, ...(await autoPlay(db, body?.all === true)) });
  }
  return null;
}
