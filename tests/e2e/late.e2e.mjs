// No check-in: late staff adds, withdrawals until the bracket starts, "Rebalance affected teams only", removing teams (before review and live), auto-close.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); return { ...j, status: r.status, tstatus: j.status }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const A = mint("998000000000000001");
const MEM = "998000000000000078";
sql(`DELETE FROM admins WHERE discord_id = '${MEM}'; INSERT INTO admins (discord_id, label, role) VALUES ('${MEM}','m','member')`);
const M = mint(MEM);
const P = (n) => mint("997000000000000" + String(n).padStart(3, "0")); // test player n's account
const R = (n) => "TEST" + String(n).padStart(3, "0");
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM tournament; DELETE FROM links WHERE discord_id LIKE '997%' OR rsc_id LIKE 'TEST%'");
const view = (who = A) => call(who, "GET", "/api/tournament");
const status = (s, extra = {}) => call(A, "POST", "/api/admin/tournament/status", { status: s, ...extra });
const ET = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
let start = Date.now() + 26 * 3600e3; while (ET(start) < 12 || ET(start) > 22) start += 3600e3;
const D = { startTime: new Date(start).toISOString(), signupClose: new Date(start - 30 * 60e3).toISOString() };
const members = (t) => t.members.map((m) => m.rscId).sort().join();

// Test events are staff-only, so player actions need the event to look like a normal one (made-up players stay).
const asPlayers = (on) => sql(`UPDATE tournament SET config = json_set(config, '$.test', json('${on ? "false" : "true"}'))`);
async function setup(name, cfg, n, teams = false) {
  reset();
  await call(A, "POST", "/api/admin/tournament", { name, test: true });
  const r = await call(A, "PUT", "/api/admin/tournament", { config: { ...D, ...cfg } });
  if (r.status !== 200) throw new Error("setup: " + r.error);
  await status("signups_open");
  for (let left = n; left > 0; left -= 100) await call(A, "POST", "/api/admin/test/players", { count: Math.min(100, left), teams });
}
const playAll = async () => { for (let i = 0; i < 200; i++) { const p = await call(A, "POST", "/api/admin/test/play", { all: true }); if (p.done || (!p.played && !p.more)) break; } };

// ===== 1. Defaults and schedule =====
reset();
await call(A, "POST", "/api/admin/tournament", { name: "Plain" });
let v = await view();
ok(!("withdrawDeadline" in v.config) && !("checkinOpen" in v.config) && !("checkinClose" in v.config), "new event has no withdrawal deadline or check-in fields", v.config);
let r = await status("signups_open");
ok(r.status === 400 && /start time/.test(r.error) && /signups close/.test(r.error) && !/withdraw|check/i.test(r.error), "opening signups needs only start time + signups close", r);
ok((await call(A, "PUT", "/api/admin/tournament", { config: D })).status === 200 && (await status("signups_open")).status === 200, "start + signups close are enough to open");
// Auto-close: the close time passes, the next request sees signups closed.
reset();
await call(A, "POST", "/api/admin/tournament", { name: "Autoclose", test: true });
await call(A, "PUT", "/api/admin/tournament", { config: { startTime: D.startTime, signupClose: new Date(Date.now() + 2500).toISOString() } });
await status("signups_open");
await call(A, "POST", "/api/admin/test/players", { count: 3 });
ok((await view()).tstatus === "signups_open", "before the close time: signups open");
await new Promise((x) => setTimeout(x, 3200));
v = await view();
ok(v.tstatus === "signups_closed", "after the close time: signups closed on their own", v.tstatus);
r = await status("signups_open");
ok(r.status === 400 && /close time has passed/.test(r.error), "can't reopen until the close time is moved later", r);

// ===== 2. Solo 3v3: late adds and withdrawals through team review =====
await setup("Late solo", { teamSize: 3, signupType: "solo" }, 16);
sql(`DELETE FROM signups WHERE rsc_id IN ('${R(13)}','${R(14)}','${R(15)}','${R(16)}')`); // these four never signed up
asPlayers(true);
ok((await status("signups_closed")).status === 200, "close signups early");
r = await call(P(13), "POST", "/api/tournament/signup");
ok(r.status === 400 && /closed/.test(r.error), "players can't sign up after close", r);
let m1 = (await view(P(1))).me;
ok(m1.canWithdraw && !m1.withdrawsTeam && !("canCheckin" in m1), "after close: players can still withdraw (no check-in)", m1);
r = await call(A, "POST", "/api/admin/tournament/signups", { rscId: R(13).toLowerCase() });
ok(r.status === 200 && !r.review, "staff add a late player after close (RSC ID any case)", r);
ok((await call(A, "POST", "/api/admin/tournament/signups", { rscId: R(13) })).status === 409, "can't add someone already in");
ok((await call(A, "POST", "/api/admin/tournament/signups", { rscId: "NOPE999" })).status === 400, "unknown RSC ID refused");
ok((await call(A, "POST", "/api/admin/tournament/teams", { members: [R(14), R(15), R(16)] })).status === 400, "solo event: can't add a full team");
r = await call(M, "POST", "/api/admin/tournament/signups", { rscId: R(14) });
ok(r.status === 200, "committee members can add late players too", r);
ok((await call(P(14), "DELETE", "/api/tournament/signup")).status === 200 && (await call(A, "POST", "/api/admin/tournament/signups", { rscId: R(14) })).status === 200, "a late-added player can withdraw, and staff can add them back");
ok((await status("team_review")).status === 200, "team review starts from signups closed");
v = await view();
ok(v.teams.length === 4 && v.teams.every((t) => t.members.length === 3) && v.waitlist.length === 2 && !v.dropped.length, "14 signed up → 4 teams + 2 waitlist, nobody dropped", { t: v.teams.length, w: v.waitlist.length });
const before = new Map(v.teams.map((t) => [t.id, members(t)]));
// two players on different auto teams withdraw during review
const [ta, tb] = v.teams;
const num = (rsc) => Number(rsc.slice(4));
for (const t of [ta, tb]) ok((await call(P(num(t.members[0].rscId)), "DELETE", "/api/tournament/signup")).status === 200, `review: ${t.members[0].rscId} withdraws (only themselves)`);
v = await view();
ok(v.teams.length === 4 && v.teams.find((t) => t.id === ta.id).members.length === 2 && v.teams.find((t) => t.id === tb.id).members.length === 2, "review: two teams short, nobody else moved");
r = await call(A, "POST", "/api/admin/review/fix");
v = await view();
ok(r.ok && r.filled === 2 && r.merged === 0 && v.teams.length === 4 && v.teams.every((t) => t.members.length === 3) && v.waitlist.length === 0, "fix: both gaps filled from the waitlist", { r, t: v.teams.map((t) => t.members.length), w: v.waitlist.length });
ok(v.teams.filter((t) => t.id !== ta.id && t.id !== tb.id).every((t) => members(t) === before.get(t.id)), "fix: the two whole teams keep their players");
// two more withdraw with nobody left to fill: one short team is broken up to fill the other
const [tc, td] = v.teams.filter((t) => t.id !== ta.id);
for (const t of [tc, td]) await call(P(num(t.members[0].rscId)), "DELETE", "/api/tournament/signup");
r = await call(A, "POST", "/api/admin/review/fix");
v = await view();
ok(r.merged === 1 && r.filled === 1 && r.waitlisted === 1 && v.teams.length === 3 && v.teams.every((t) => t.members.length === 3) && v.waitlist.length === 1, "fix: 2+2 short with no spares → one team broken up, 3 full teams, 1 waits", { r, t: v.teams.map((t) => t.members.length), w: v.waitlist.length });
// late adds in review form a new team with the waiting player
r = await call(A, "POST", "/api/admin/tournament/signups", { rscId: R(15) });
ok(r.status === 200 && r.review, "staff add in team review (told to rebalance)", r);
await call(A, "POST", "/api/admin/tournament/signups", { rscId: R(16) });
v = await view();
ok(v.players.length === 2, "review: late adds wait under 'not on a team yet'", v.players.length);
r = await call(A, "POST", "/api/admin/review/fix");
v = await view();
ok(r.newTeams === 1 && v.teams.length === 4 && v.teams.every((t) => t.members.length === 3) && !v.players.length && !v.waitlist.length, "fix: two late adds + the waiting player make a new team", r);
ok((await call(A, "POST", "/api/admin/review/fix")).filled === 0, "fix again: nothing to do");
// back to signups closed: auto teams go, waitlist returns, staff drops stay dropped
await call(A, "DELETE", `/api/admin/review/teams/${v.teams[0].id}`);
ok((await status("signups_closed")).status === 200, "back to signups closed");
v = await view();
ok(!v.teams.length && v.dropped.length === 3 && v.players.length === 9, "undo: teams cleared, dropped players stay dropped", { t: v.teams.length, d: v.dropped.length, p: v.players.length });

// ===== 3. Mixed: full teams, staff add a team, remove a team before review, withdraw a full team in review =====
await setup("Late mixed", { teamSize: 3, signupType: "mixed" }, 12, true);
await call(A, "POST", "/api/admin/test/players", { count: 6 });
sql(`DELETE FROM signups WHERE rsc_id IN ('${R(16)}','${R(17)}','${R(18)}')`);
asPlayers(true);
await status("signups_closed");
r = await call(A, "POST", "/api/admin/tournament/teams", { name: "Late Lads", members: [R(16), R(17), R(18)] });
ok(r.status === 200 && r.name === "Late Lads", "staff add a full team after close", r);
ok((await call(A, "POST", "/api/admin/tournament/teams", { members: [R(1), R(2)] })).status === 400, "a staff-added team needs exactly 3 players");
v = await view();
const pre = v.teams.filter((t) => !t.generated);
ok(pre.length === 5, "5 full teams before review (4 test teams + the late one)", pre.length);
r = await call(A, "DELETE", `/api/admin/tournament/teams/${pre[0].id}`);
v = await view();
ok(r.status === 200 && v.teams.length === 4 && !v.teams.some((t) => t.id === pre[0].id) && !pre[0].members.some((m) => v.players.some((p) => p.rscId === m.rscId)), "staff remove a whole team before review (signups gone too)", r);
await status("team_review");
v = await view();
const late = v.teams.find((t) => t.name === "Late Lads");
ok(late && late.bracketId && !late.issues.length, "late team is in the bracket and ready", late);
const full = v.teams.find((t) => !t.generated && t.name !== "Late Lads");
const cap = full.members[0].rscId;
let mc = (await view(P(num(cap)))).me;
ok(mc.canWithdraw && mc.withdrawsTeam, "review: a full team's player withdraws the whole team", mc);
await call(P(num(cap)), "DELETE", "/api/tournament/signup");
v = await view();
ok(!v.teams.some((t) => t.id === full.id), "review: full team withdrawn");
r = await call(A, "POST", "/api/admin/tournament/teams", { name: "Later", members: late.members.map((m) => m.rscId) });
ok(r.status === 409, "can't add players already in the event", r);

// ===== 4. Live: remove a team, its series become forfeits =====
async function liveRun(label, cfg, n, format, removeAt) {
  await setup(label, cfg, n);
  await status("signups_closed"); await status("team_review");
  v = await view();
  r = await status("live", { formats: { [v.brackets[0].id]: format } });
  if (r.status !== 200) { ok(false, `${label}: live`, r); return; }
  if (removeAt === "later") { await call(A, "POST", "/api/admin/test/play", { all: false }); }
  v = await view();
  const b = v.brackets[0].bracket;
  const ready = b.series.find((s) => s.status === "ready" && s.teamA && s.teamB);
  const out = ready.teamA.id;
  r = await call(A, "POST", `/api/admin/teams/${out}/remove`);
  ok(r.status === 200, `${label}: remove a team mid-bracket`, r);
  v = await view();
  let s = v.brackets[0].bracket.series;
  ok(v.teams.find((t) => t.id === out).removed && s.some((x) => (x.teamA?.id === out && x.teamA.removed) || (x.teamB?.id === out && x.teamB.removed)), `${label}: team marked removed in the teams list and bracket`);
  const mineNow = s.filter((x) => [x.teamA?.id, x.teamB?.id].includes(out));
  ok(mineNow.filter((x) => x.status === "ready").length === 0, `${label}: none of its series is left waiting to be played`, mineNow.map((x) => [x.roundName, x.status]));
  ok(mineNow.filter((x) => x.status === "complete" && x.round >= ready.round).every((x) => x.forfeit && x.winner !== out), `${label}: its series are forfeits, opponents go through`, mineNow.map((x) => [x.roundName, x.forfeit, x.winner]));
  ok((await call(A, "POST", `/api/admin/teams/${out}/remove`)).status === 200, `${label}: removing again is harmless`);
  await playAll();
  v = await view();
  s = v.brackets[0].bracket.series;
  const mine = s.filter((x) => [x.teamA?.id, x.teamB?.id].includes(out) && x.status !== "bye");
  ok(v.tstatus === "complete", `${label}: event finishes`, v.tstatus);
  ok(mine.every((x) => x.status === "complete") && mine.filter((x) => x.round >= ready.round || x.bracket !== ready.bracket).every((x) => x.winner !== out && x.forfeit), `${label}: every later series of the removed team was a forfeit (${mine.length})`, mine.map((x) => [x.roundName, x.forfeit, x.winner === out]));
  ok((await call(A, "POST", `/api/admin/teams/${v.teams.find((t) => t.id !== out).id}/remove`)).status === 400, `${label}: can't remove once finished`);
}
await liveRun("single 1v1", { teamSize: 1, signupType: "solo" }, 8, "single");
await liveRun("double 3v3", { teamSize: 3, signupType: "solo" }, 18, "double");
await liveRun("swiss 1v1", { teamSize: 1, signupType: "solo" }, 8, "swiss", "later");
await liveRun("groups 1v1", { teamSize: 1, signupType: "solo" }, 8, "groups");
// groups: all of the removed team's group games are forfeited at once
await setup("groups now", { teamSize: 1, signupType: "solo" }, 8);
await status("signups_closed"); await status("team_review");
v = await view();
await status("live", { formats: { [v.brackets[0].id]: "groups" } });
v = await view();
const gt = v.brackets[0].bracket.groups[0].table[0].id;
await call(A, "POST", `/api/admin/teams/${gt}/remove`);
v = await view();
const gs = v.brackets[0].bracket.series.filter((x) => x.bracket === "G" && [x.teamA?.id, x.teamB?.id].includes(gt));
ok(gs.length === 3 && gs.every((x) => x.status === "complete" && x.forfeit && x.winner !== gt), "groups: all 3 group games of the removed team are forfeits right away", gs.map((x) => [x.status, x.forfeit]));
// a committee member can't remove their own team
const own = v.teams.find((t) => t.id !== gt);
sql(`DELETE FROM links WHERE discord_id = '${MEM}'; UPDATE links SET discord_id = '${MEM}' WHERE rsc_id = '${own.members[0].rscId}'`);
r = await call(M, "POST", `/api/admin/teams/${own.id}/remove`);
ok(r.status === 403 && /on this team/.test(r.error), "member can't remove their own team", r);
// back to team review clears the removed flag
await status("team_review");
v = await view();
ok(!v.teams.some((t) => t.removed), "back to team review: removed flag cleared");

// ===== 5. 1v1 in review: a withdrawal removes the entry; a late add becomes an entry =====
await setup("1v1 review", { teamSize: 1, signupType: "solo" }, 9);
sql(`DELETE FROM signups WHERE rsc_id = '${R(9)}'`);
asPlayers(true);
await status("signups_closed"); await status("team_review");
v = await view();
ok(v.teams.length === 8, "1v1: 8 entries");
await call(P(num(v.teams[0].members[0].rscId)), "DELETE", "/api/tournament/signup");
v = await view();
ok(v.teams.length === 7 && v.teams.every((t) => t.members.length === 1), "1v1: withdrawal removes that entry (no empty entries)", v.teams.length);
await call(A, "POST", "/api/admin/tournament/signups", { rscId: R(9) });
r = await call(A, "POST", "/api/admin/review/fix");
v = await view();
ok(r.newTeams === 1 && v.teams.length === 8 && v.teams.some((t) => t.members[0].rscId === R(9) && t.name === t.members[0].name), "1v1: late add becomes an entry named after the player", r);
ok((await status("live", { formats: { [v.brackets[0].id]: "single" } })).status === 200, "1v1: bracket starts");
r = await call(P(num(v.teams[1].members[0].rscId)), "DELETE", "/api/tournament/signup");
ok(r.status === 400 && /bracket has started/.test(r.error), "no withdrawing once the bracket starts", r);
ok((await call(A, "POST", "/api/admin/tournament/signups", { rscId: R(1) })).status === 400, "no staff adds once the bracket starts");

reset();
sql(`DELETE FROM admins WHERE discord_id = '${MEM}'; DELETE FROM links WHERE discord_id = '${MEM}'`);
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
