// Rebuilds public/demo-data.js (the demo's canned data): two finished events (for the leaderboard) and one live
// 8-team bracket with a few results. All players are made up.
//
// It WIPES the tournament and history tables, so run it only against a throwaway copy of a local DB, never your
// working data. Needs: a tier order and a head admin in that DB, and `wrangler dev` running on it.
//   cp -R .wrangler/state /tmp/demo-state
//   npx wrangler dev --port 8790 --persist-to /tmp/demo-state
//   node scripts/demo-data.mjs <repo root> /tmp/demo-state public/demo-data.js <head admin Discord ID> [http://localhost:8790]
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import crypto from "node:crypto";
const [ROOT, STATE, OUT, HEAD_ID, BASE] = process.argv.slice(2); process.chdir(ROOT);
const B = BASE ?? "http://localhost:8790";
if (!STATE || !HEAD_ID || /(^|\/)\.wrangler(\/|$)/.test(STATE)) { console.error("Use a throwaway copy of the DB (not .wrangler/state) and pass a head admin's Discord ID."); process.exit(1); }
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "demo", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const A = mint(HEAD_ID);
const call = async (m, p, b, ck = A) => { const r = await fetch(B + p, { method: m, headers: { Cookie: ck, Origin: B, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) console.log("!!", m, p, r.status, j.error); return j; };
const FIRST = ["Nova", "Blitz", "Echo", "Pixel", "Turbo", "Rook", "Comet", "Jinx", "Vapor", "Mango", "Orbit", "Ziggy", "Rumble", "Flick", "Ace", "Dash", "Kilo", "Spark", "Bolt", "Fizz", "Glide", "Hex", "Ion", "Juno", "Koi", "Lumen", "Mist", "Nimbus", "Onyx", "Pulse", "Quill", "Rift", "Sable", "Tempo", "Umbra", "Volt"];
sql(`DELETE FROM audit_log; DELETE FROM results; DELETE FROM entry_members; DELETE FROM entries; DELETE FROM event_brackets; DELETE FROM events; UPDATE settings SET discord_guild_id = NULL, discord_guild_pending = NULL`);
async function event(name, { format, play, finish }) {
  sql("UPDATE tournament SET config = json_set(config, '$.test', json('true'))"); // leftovers: clear without archiving
  await call("DELETE", "/api/admin/tournament", { confirmName: "x" });
  await call("POST", "/api/admin/tournament", { name, test: true });
  await call("PUT", "/api/admin/tournament", { config: { teamSize: 3, signupType: "solo", gameMode: "standard", format, startTime: new Date(Math.floor(Date.now() / 864e5) * 864e5 + 2 * 864e5 + 1 * 36e5).toISOString() } });
  await call("POST", "/api/admin/tournament/status", { status: "signups_open" });
  await call("POST", "/api/admin/test/players", { count: 24 });
  const tp = sql("SELECT rsc_id FROM test_players ORDER BY rsc_id");
  sql(tp.map((p) => { const i = Number(p.rsc_id.slice(4)) - 1; return `UPDATE test_players SET name = '${FIRST[i % FIRST.length] + ["", "Byte", "Fox"][Math.floor(i / FIRST.length)]}' WHERE rsc_id = '${p.rsc_id}'`; }).join("; "));
  await call("POST", "/api/admin/tournament/status", { status: "signups_closed" });
  await call("POST", "/api/admin/tournament/status", { status: "team_review" });
  await call("POST", "/api/admin/tournament/status", { status: "live" });
  for (let i = 0; i < play; i++) { const r = await call("POST", "/api/admin/test/play", { all: !!finish }); if (i % 5 === 0) console.log(name, "play", r.played, r.done, r.more); if (finish && (r.done || !r.played)) break; }
  sql(`UPDATE tournament SET config = json_set(config, '$.test', json('false'), '$.official', json('true'))`);
}
await event("Demo Cup #1", { format: "single", play: 40, finish: true });
let t = await call("GET", "/api/tournament"); console.log("cup1", t.status);
if (t.status === "live") await call("POST", "/api/admin/tournament/status", { status: "complete" });
await call("DELETE", "/api/admin/tournament", { confirmName: "Demo Cup #1" });
await event("Demo Cup #2", { format: "double", play: 60, finish: true });
t = await call("GET", "/api/tournament"); console.log("cup2", t.status);
if (t.status === "live") await call("POST", "/api/admin/tournament/status", { status: "complete" });
await call("DELETE", "/api/admin/tournament", { confirmName: "Demo Cup #2" });
console.log("events", sql("SELECT COUNT(*) n FROM events")[0].n);
await event("Demo Weekly", { format: "single", play: 1, finish: false });
// The demo viewer is a made-up player on one of the teams.
const pick = sql("SELECT l.discord_id d FROM series s JOIN team_members m ON m.team_id = s.team_a JOIN links l ON l.rsc_id = m.rsc_id WHERE s.status = 'ready' ORDER BY s.id, m.rsc_id LIMIT 1")[0].d; // on a team with a match to play
const P = mint(pick);
const out = {};
const grab = async (p, ck = P) => (out[p] = await call("GET", p, null, ck));
await grab("/api/tournament");
await grab("/api/me");
await grab("/api/stats/meta");
for (const s of [""]) await grab(`/api/stats/leaderboard?${s}`);
await grab("/api/stats/archive?season=all");
await grab("/api/stats/hof");
for (const e of out["/api/stats/archive?season=all"].events ?? []) await grab(`/api/stats/archive/${e.id}`);
for (const r of (out["/api/stats/leaderboard?"].rows ?? [])) await grab(`/api/stats/players/${encodeURIComponent(r.rscId)}`);
// Made-up tier names and season so nothing from the real settings ends up in the repo.
const order = out["/api/stats/meta"].tierOrder ?? [];
const FAKE = ["Apex", "Summit", "Peak", "Ridge", "Crest", "Ridgeback", "Foothill", "Valley", "Meadow", "Shore", "Reef", "Delta"];
const season = out["/api/stats/meta"].current;
let s = JSON.stringify(out).replace(/TEST(\d{3})/g, "DEMO$1").replace(/Test Player /g, "Player ")
  .replace(/"discordId":"\d+"/g, '"discordId":"0"');
order.forEach((t, i) => { s = s.split(JSON.stringify(t)).join(JSON.stringify(FAKE[i] ?? "Tier " + (i + 1))); });
if (season != null) s = s.replace(new RegExp(`("(season|number|current|lastSeason)":)${season}(?![0-9])`, "g"), "$11").split(`Season ${season}`).join("Season 1");
fs.writeFileSync(OUT, "// Canned data for the demo (generated from made-up players; no real player data).\nwindow.DEMO_DATA = " + s + ";\n");
console.log("keys", Object.keys(out).length, "bytes", s.length, "me", out["/api/me"].state, out["/api/me"].playerName, "teams", out["/api/tournament"].brackets?.[0]?.teamCount);
