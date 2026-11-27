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
const D = (() => { const H = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
  const fwd = (m) => { while (H(m) < 12) m += 1800e3; return m; }; const slot = Math.floor(Date.now() / 1800e3) * 1800e3;
  let open = slot; while (H(open) < 12) open -= 1800e3; const close = fwd(slot + 3600e3), start = fwd(close + 3600e3);
  const I = (m) => new Date(m).toISOString(); return { startTime: I(start), signupClose: I(close), withdrawDeadline: I(close), checkinOpen: I(open), checkinClose: I(close) }; })();

const { s: sheetId } = sql("SELECT contracts_sheet_id s FROM settings")[0];
const csv = await (await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=Contracts`)).text();
const rows = csv.split("\n").slice(1).map((l) => l.split('","').map((x) => x.replace(/"/g, ""))).filter((r) => /^RSC\d+$/.test(r[0]) && Number(r[5]) > 0 && r[9]);
const want = { Legend: 3, Elite: 12, Veteran: 12, Rival: 9, Challenger: 3 };
let n = 0; const people = [];
for (const [tier, k] of Object.entries(want)) for (const r of rows.filter((x) => x[9] === tier).slice(0, k)) people.push({ d: String(993000000000000001n + BigInt(n++)), rsc: r[0], tier, mmr: Number(r[5]) });
sql(people.map((p) => `INSERT INTO links (discord_id, rsc_id) VALUES ('${p.d}','${p.rsc}')`).join(";"));
people.forEach((p) => (p.c = mint(p.d)));
const T = (tier) => people.filter((p) => p.tier === tier);
const A = mint("998000000000000001");
const put = (config) => call(A, "PUT", "/api/admin/tournament", { config });
const status = (s, extra = {}) => call(A, "POST", "/api/admin/tournament/status", { status: s, ...extra });
const view = (who = A) => call(who, "GET", "/api/tournament");
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM tournament");

// ===== 1. Split by tier, offered Elite/Veteran/Rival/Challenger (Legend not offered) =====
await call(A, "POST", "/api/admin/tournament", { name: "Split" });
let r = await put({ ...D, teamSize: 3, signupType: "solo", split: "tier", offered: ["Elite", "Veteran", "Rival", "Challenger"], mmrCap: 4000, tier: "Elite" });
let v = await view();
ok(r.ok && v.config.split === "tier" && v.config.mmrCap === null && v.config.tier === null, "split config saved; cap and tier limit cleared", r);
ok(v.levels?.join() === "Elite,Veteran,Rival,Challenger", "offered levels listed", v.levels);
await status("signups_open");
r = await call(T("Legend")[0].c, "POST", "/api/tournament/signup");
ok(r.status === 403 && /no bracket/.test(r.error), "Legend blocked: no bracket at or above their level", r);
for (const p of [...T("Elite"), ...T("Veteran"), ...T("Rival"), ...T("Challenger")]) await call(p.c, "POST", "/api/tournament/signup");
v = await view(T("Rival")[0].c);
ok(v.me.level === "Rival" && v.players.every((p) => p.level), "players see their expected level before review", v.me);
await status("signups_closed");
ok((await status("team_review")).ok, "team review");
v = await view();
let names = v.brackets.map((b) => `${b.name}:${b.teamCount}`).join(" | ");
// Elite 4, Veteran 4, Rival 3 (<4) + Challenger 1 (<4): Challenger merges up into Rival (4) → done.
ok(names === "Elite:4 | Veteran:4 | Rival + Challenger:4", `auto grouping (${names})`);
const tierOf = new Map(people.map((p) => [p.rsc, p.tier]));
const okLevels = v.teams.every((tm) => { const b = v.brackets.find((x) => x.id === tm.bracketId); return tm.members.every((m) => b.keys.includes(tierOf.get(m.rscId))); });
ok(okLevels, "every generated team only has players from its bracket's tiers");
ok(v.teams.every((tm) => !tm.issues.length), "no team issues");
const elite = v.brackets[0], vet = v.brackets[1], low = v.brackets[2];
// merge Rival+Challenger up into Veteran, then split it, then auto
r = await call(A, "POST", `/api/admin/review/brackets/${low.id}/merge`, { dir: "up" });
v = await view();
names = v.brackets.map((b) => `${b.name}:${b.teamCount}`).join(" | ");
ok(r.ok && names === "Elite:4 | Veteran + Rival + Challenger:8", `merge up (${names})`, r);
ok((await call(A, "POST", `/api/admin/review/brackets/${elite.id}/merge`, { dir: "up" })).status === 400, "nothing above the top bracket");
r = await call(A, "POST", `/api/admin/review/brackets/${v.brackets[1].id}/split`);
v = await view();
names = v.brackets.map((b) => `${b.name}:${b.teamCount}`).join(" | ");
ok(r.ok && names === "Elite:4 | Veteran:4 | Rival:3 | Challenger:1", `split back into levels (${names})`);
r = await status("live");
ok(r.status === 400 && /at least 4/.test(r.error), "can't start with a bracket under 4 teams", r);
ok((await call(A, "POST", "/api/admin/review/brackets/auto", {})).ok, "redo automatic grouping");
v = await view();
ok(v.brackets.map((b) => b.name).join(" | ") === "Elite | Veteran | Rival + Challenger", "auto grouping restored");
// solos of a merged bracket balance by MMR across both tiers
const mixedTeams = v.teams.filter((tm) => tm.bracketId === v.brackets[2].id);
ok(mixedTeams.length === 4 && mixedTeams.every((tm) => tm.members.length === 3), "Rival + Challenger: 4 balanced teams");
// per-bracket formats
const fm = Object.fromEntries(v.brackets.map((b) => [b.id, "single"]));
fm[v.brackets[0].id] = "groups";
r = await status("live", { formats: fm });
ok(r.status === 400 && /exactly 8/.test(r.error), "groups need 8 teams in that bracket", r);
fm[v.brackets[0].id] = "single";
ok((await status("live", { formats: fm })).ok, "all brackets start together");
v = await view();
ok(v.brackets.every((b) => b.status === "live" && b.format === "single" && b.bracket?.series.length === 3), "each bracket has its own 4-team bracket");
ok(v.bracket === null, "no single-bracket shortcut with several brackets");
const ids = v.brackets.flatMap((b) => b.bracket.series.map((s) => s.id));
ok(new Set(ids).size === ids.length, "series ids don't collide across brackets");
// a player sees their own bracket's series
const p0 = T("Veteran")[0];
const pv = await view(p0.c);
const myB = pv.brackets.find((b) => b.id === pv.me.bracketId);
ok(myB?.name === "Veteran" && pv.me.series && myB.bracket.series.some((s) => s.id === pv.me.series.seriesId), "player's series comes from their bracket");
// finish Elite only → event still live; then the others → complete
const finish = async (b) => { for (let k = 0; k < 2; k++) { const vv = await view(); const bb = vv.brackets.find((x) => x.id === b.id); for (const s of bb.bracket.series.filter((x) => x.status === "ready")) await call(A, "POST", `/api/admin/series/${s.id}`, { scoreA: Math.floor(s.bestOf / 2) + 1, scoreB: 0 }); } };
await finish(v.brackets[0]);
v = await view();
ok(v.brackets[0].status === "complete" && v.status === "live", "one bracket complete, event still live");
await finish(v.brackets[1]); await finish(v.brackets[2]);
v = await view();
ok(v.status === "complete" && v.brackets.every((b) => b.status === "complete"), "event complete when every bracket is");
ok((await status("team_review", { confirmName: "Split" })).ok && (await view()).brackets.every((b) => b.status === "review" && !b.bracket), "back to review resets every bracket");
ok((await status("signups_closed")).ok && (await view()).brackets.length === 0, "back to check-in removes brackets");
reset();

// ===== 2. Mixed: premade team stays together through merges; plays at its highest player's level =====
await call(A, "POST", "/api/admin/tournament", { name: "Mixed split" });
await put({ ...D, teamSize: 3, signupType: "mixed", split: "tier" });
await status("signups_open");
const [cap, m1, m2] = [T("Challenger")[0], T("Rival")[0], T("Veteran")[0]];
const tm = await call(cap.c, "POST", "/api/tournament/team", { name: "", members: [m1.rsc, m2.rsc] });
for (const m of [m1, m2]) await call(m.c, "POST", `/api/tournament/invites/${tm.teamId}/accept`);
const solos = [...T("Veteran").slice(1, 10), ...T("Rival").slice(1, 4)];
for (const p of solos) await call(p.c, "POST", "/api/tournament/signup");
v = await view(cap.c);
ok(v.teams.find((x) => x.id === tm.teamId)?.level === "Veteran", "premade team's level = its highest player (Veteran)");
await status("signups_closed");
await status("team_review");
v = await view();
names = v.brackets.map((b) => `${b.name}:${b.teamCount}`).join(" | ");
// Veteran: premade + 9 solos = 4 teams; Rival: 3 solos = 1 team → merges up
ok(names === "Veteran + Rival:5", `premade counted in Veteran; small Rival merged (${names})`);
const pre = v.teams.find((x) => x.id === tm.teamId);
ok(pre && pre.members.map((m) => m.rscId).sort().join() === [cap.rsc, m1.rsc, m2.rsc].sort().join() && !pre.generated, "premade team kept intact");
r = await call(A, "POST", `/api/admin/review/brackets/${v.brackets[0].id}/split`);
v = await view();
ok(v.teams.find((x) => x.id === tm.teamId)?.bracketId === v.brackets.find((b) => b.name === "Veteran").id, "after split the premade team is in Veteran");
reset();

// ===== 3. 1v1 by division (and legacy single-division config) =====
await call(A, "POST", "/api/admin/tournament", { name: "1v1 div" });
sql(`UPDATE tournament SET config = json_remove(json_set(config, '$.teamSize', 1, '$.signupType', 'solo', '$.division', 'mid'), '$.split', '$.offered')`);
v = await view();
ok(v.config.split === "division" && v.config.offered?.join() === "mid" && v.levels?.join() === "Mid", "old 'Mid division' 1v1 config reads as split by division, Mid only", v.config);
reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
