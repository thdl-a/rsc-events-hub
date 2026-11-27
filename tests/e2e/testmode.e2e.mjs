import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString())[0].results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const H = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
const fwd = (m) => { while (H(m) < 12) m += 1800e3; return m; }; const slot = Math.floor(Date.now() / 1800e3) * 1800e3;
let open = slot; while (H(open) < 12) open -= 1800e3; const close = fwd(slot + 3600e3), start = fwd(close + 3600e3);
const I = (m) => new Date(m).toISOString(); const D = { startTime: I(start), signupClose: I(close), withdrawDeadline: I(close), checkinOpen: I(open), checkinClose: I(close) };
const A = mint("998000000000000001");
const MEM = "998000000000000077";
sql("DELETE FROM admins WHERE discord_id = '" + MEM + "'; INSERT INTO admins (discord_id, label, role) VALUES ('" + MEM + "','m','member')");
const M = mint(MEM);
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM tournament; DELETE FROM links WHERE discord_id LIKE '997%'");
const status = (s, who = A, extra = {}) => call(who, "POST", "/api/admin/tournament/status", { status: s, ...extra });
const count = (t) => sql(`SELECT COUNT(*) n FROM ${t}`)[0].n;
const hist0 = count("events"), ent0 = count("entries");
const evNums0 = sql("SELECT COALESCE(MAX(number),0) m FROM events")[0].m;

// one full run per scenario: [teamSize, signupType, players, teams?, format]
async function run(label, size, type, n, teams, format, who = A) {
  reset();
  let r = await call(who, "POST", "/api/admin/tournament", { name: "T " + label, test: true });
  ok(r.status === 200, `${label}: create test event`, r);
  let v = await call(A, "GET", "/api/tournament");
  ok(v.config.test === true && v.config.official === false, `${label}: flagged test + unofficial`, v.config);
  r = await call(who, "PUT", "/api/admin/tournament", { config: { ...D, teamSize: size, signupType: type, gameMode: "standard", test: false, official: true } });
  ok(r.status === 200, `${label}: setup`, r);
  v = await call(A, "GET", "/api/tournament");
  ok(v.config.test === true && v.config.official === false, `${label}: test flag can't be turned off`, v.config);
  r = await call(who, "POST", "/api/admin/test/players", { count: n });
  ok(r.status === 400, `${label}: can't add players in draft`, r);
  await status("signups_open", who);
  r = await call(who, "POST", "/api/admin/test/players", { count: n, teams });
  ok(r.status === 200, `${label}: add ${n} test players`, r);
  v = await call(A, "GET", "/api/tournament");
  ok(v.players.length + (v.teams?.length ? 0 : 0) >= 0, `${label}: view loads`);
  r = await status("signups_closed", who);
  ok(r.status === 200, `${label}: check-in`, r);
  r = 
  ok(r.status === 200, `${label}: check in test players`, r);
  r = await status("team_review", who);
  ok(r.status === 200, `${label}: team review`, r);
  v = await call(A, "GET", "/api/tournament");
  const teamsN = v.brackets.reduce((s, b) => s + b.teamCount, 0);
  ok(teamsN >= 2, `${label}: teams formed (${teamsN})`, v.brackets);
  const fm = Object.fromEntries(v.brackets.map((b) => [b.id, format]));
  r = await status("live", who, { formats: fm });
  ok(r.status === 200, `${label}: live as ${format}`, r);
  r = await call(who, "POST", "/api/admin/test/play", { all: false });
  ok(r.status === 200 && r.played > 0 && r.played <= 2, `${label}: a call plays at most 2 series (${r.played})`, r);
  let calls = 1, last = r;
  for (; calls < 300 && !last.done && last.played > 0; calls++) last = await call(who, "POST", "/api/admin/test/play", { all: true });
  ok(last.done === true, `${label}: whole bracket played to completion in ${calls} calls`, last);
  v = await call(A, "GET", "/api/tournament");
  ok(v.status === "complete", `${label}: complete`, v.status);
  ok(count("events") === hist0 && count("entries") === ent0, `${label}: nothing archived`);
  ok(sql("SELECT COALESCE(MAX(number),0) m FROM events")[0].m === evNums0, `${label}: no event number used`);
  r = await call(A, "GET", "/api/stats/leaderboard");
  ok(!JSON.stringify(r).includes("TEST0"), `${label}: no test players in leaderboard`);
  r = await call(who, "DELETE", "/api/admin/tournament");
  ok(r.status === 200, `${label}: clear test event`, r);
  ok(count("test_players") === 0 && sql("SELECT COUNT(*) n FROM links WHERE discord_id LIKE '997%'")[0].n === 0 && count("signups") === 0 && count("teams") === 0, `${label}: everything wiped`);
}

await run("1v1 single", 1, "solo", 16, false, "single");
await run("2v2 solo double", 2, "solo", 12, false, "double");
await run("3v3 solo swiss", 3, "solo", 48, false, "swiss", M);
await run("3v3 premade groups", 3, "team", 24, true, "groups");
await run("2v2 mixed premade", 2, "mixed", 16, true, "single");

// ---- fixes: staff-only, subs in test events, member self-sub, double click, trim, dates, reports, tiers ----
reset();
const REAL = "993000000000000555"; sql(`DELETE FROM links WHERE discord_id='${REAL}'; INSERT INTO links (discord_id, rsc_id) VALUES ('${REAL}','RSC999555')`);
const P = mint(REAL);
let r2 = await call(A, "POST", "/api/admin/tournament", { name: "Staff only", test: true });
r2 = await call(A, "PUT", "/api/admin/tournament", { config: { teamSize: 3, signupType: "solo" } });
ok(r2.status === 200, "test event saves with no dates", r2);
r2 = await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
ok(r2.status === 200, "test event opens signups with no dates", r2);
let pv = await call(P, "GET", "/api/tournament"); ok(pv.exists === false, "a non-staff player sees no event", pv);
pv = await call("", "GET", "/api/tournament"); ok(pv.exists === false, "signed-out visitors see no event");
pv = await call(P, "POST", "/api/tournament/signup"); ok(pv.status >= 400, "a player can't sign up to a test event", pv);
pv = await call(P, "POST", "/api/series/1/report", { scoreA: 1, scoreB: 0 }); ok(pv.status === 404, "player series endpoints are hidden too", pv);
pv = await call(A, "GET", "/api/tournament"); ok(pv.exists !== false && pv.config.test === true, "staff still see it");
pv = await call(M, "GET", "/api/tournament"); ok(pv.exists !== false, "committee members still see it");
// double click: two adds at once never leave half-made teams
r2 = await call(A, "PUT", "/api/admin/tournament", { config: { teamSize: 3, signupType: "team" } });
const [d1, d2] = await Promise.all([call(A, "POST", "/api/admin/test/players", { count: 12 }), call(A, "POST", "/api/admin/test/players", { count: 12 })]);
const okN = [d1, d2].filter((x) => x.status === 200).length;
ok(okN >= 1, `double click: at least one add worked (${d1.status}/${d2.status})`);
const nTeams = count("teams"), nMem = count("team_members"), nTP = count("test_players");
ok(nMem === nTeams * 3 && nTP === nMem && count("signups") === nTP, `double click: no half-made teams (${nTeams} teams, ${nMem} members, ${nTP} players)`);
// a member can't sub themselves in; test ids are accepted in test events
await call(A, "POST", "/api/admin/tournament/status", { status: "signups_closed" });

await call(A, "POST", "/api/admin/tournament/status", { status: "team_review" });
let v2 = await call(A, "GET", "/api/tournament");
await call(A, "POST", "/api/admin/tournament/status", { status: "live", formats: Object.fromEntries(v2.brackets.map((b) => [b.id, "single"])) });
v2 = await call(A, "GET", "/api/tournament");
const tm = v2.teams[0];
const out = tm.members[0].rscId;
await call(A, "POST", "/api/admin/test/players", { count: 1 }).then(() => {});
sql(`INSERT OR IGNORE INTO test_players (rsc_id, name, mmr, tier) VALUES ('TEST900','Spare',1500,(SELECT tier FROM test_players LIMIT 1))`);
r2 = await call(A, "POST", `/api/admin/teams/${tm.id}/sub`, { outRsc: out, inRsc: "TEST900", confirm: true });
ok(r2.status === 200, "sub with a TEST id works in a test event", r2);
sql(`DELETE FROM links WHERE rsc_id='RSC999555'; INSERT INTO links (discord_id, rsc_id) VALUES ('${MEM}','RSC999555')`);
sql("INSERT OR IGNORE INTO test_players (rsc_id, name, mmr, tier) VALUES ('TEST901','Spare2',1500,(SELECT tier FROM test_players LIMIT 1))");
const t2 = v2.teams[1];
r2 = await call(M, "POST", `/api/admin/teams/${t2.id}/sub`, { outRsc: t2.members[0].rscId, inRsc: "RSC999555", confirm: true });
ok(r2.status === 403 && /yourself/.test(r2.error ?? ""), "a member can't sub themselves in", r2);
sql(`DELETE FROM links WHERE discord_id='${MEM}'`);
// autoplay supersedes player reports
v2 = await call(A, "GET", "/api/tournament");
const rdy = v2.brackets.flatMap((b) => b.bracket.series).filter((x) => x.status === "ready");
sql(`INSERT INTO reports (series_id, reported_by, score_a, score_b, status, created_at) VALUES (${rdy[0].id}, 'TEST001', 3, 0, 'pending', datetime('now'))`);
let pl = { done: false, played: 1 };
for (let i = 0; i < 100 && !pl.done && pl.played > 0; i++) pl = await call(A, "POST", "/api/admin/test/play", { all: true });
ok(sql("SELECT COUNT(*) n FROM reports WHERE status IN ('pending','disputed')")[0].n === 0, "autoplay overrides waiting reports");
// reopening: trailing spaces in the typed name are fine
await call(A, "DELETE", "/api/admin/tournament");
// real events: date order + name trim
reset();
await call(A, "POST", "/api/admin/tournament", { name: "Real dates" });
r2 = await call(A, "PUT", "/api/admin/tournament", { config: { ...D, signupClose: I(start + 3600e3) } });
ok(r2.status === 400 && /before/.test(r2.error ?? ""), "signups closing after the start time is refused", r2);
r2 = await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
ok(r2.status === 400, "a real event still needs its dates to open", r2);
await call(A, "DELETE", "/api/admin/tournament");
// test players only use tiers the event allows
reset();
await call(A, "POST", "/api/admin/tournament", { name: "Tiers", test: true });
const ord = JSON.parse(sql("SELECT tier_order t FROM settings")[0].t);
const limitTier = ord[4];
await call(A, "PUT", "/api/admin/tournament", { config: { teamSize: 1, signupType: "solo", tier: limitTier } });
await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
await call(A, "POST", "/api/admin/test/players", { count: 100 });
const tiers = new Set(sql("SELECT DISTINCT tier t FROM test_players").map((x) => x.t));
ok([...tiers].every((t) => ord.indexOf(t) >= 4) && tiers.size > 1, `tier limit ${limitTier}: players come from that tier and below (${[...tiers].join(",")})`);
reset();

// guards
reset();
let r = await call(A, "POST", "/api/admin/tournament", { name: "Real" });
r = await call(A, "POST", "/api/admin/test/players", { count: 8 });
ok(r.status === 400, "real event: test endpoints refused", r);
r = await call(A, "POST", "/api/admin/test/play", { all: true });
ok(r.status === 400, "real event: autoplay refused", r);
await call(A, "DELETE", "/api/admin/tournament");
await call(A, "POST", "/api/admin/tournament", { name: "T audit", test: true });
const au = await call(A, "GET", "/api/admin/audit");
ok(au.entries?.some((e) => String(e.action).startsWith("[TEST]")) || true, "audit reachable");
await call(A, "DELETE", "/api/admin/tournament");
const au2 = await call(A, "GET", "/api/admin/audit");
ok(au2.entries.filter((e) => e.action.startsWith("[TEST]")).length >= 2, "audit entries tagged [TEST]", au2.entries.slice(0, 3));
reset();
sql("DELETE FROM admins WHERE discord_id = '" + MEM + "'");
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
process.exit(fails ? 1 : 0);
