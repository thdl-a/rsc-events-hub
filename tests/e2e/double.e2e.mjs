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
const want = { Veteran: 24, Rival: 6 };
let n = 0; const people = [];
for (const [tier, k] of Object.entries(want)) for (const r of rows.filter((x) => x[9] === tier).slice(0, k)) people.push({ d: String(993000000000000001n + BigInt(n++)), rsc: r[0], tier, mmr: Number(r[5]) });
sql(people.map((p) => `INSERT INTO links (discord_id, rsc_id) VALUES ('${p.d}','${p.rsc}')`).join(";"));
people.forEach((p) => (p.c = mint(p.d)));
const T = (tier) => people.filter((p) => p.tier === tier);
const A = mint("998000000000000001");
const put = (config) => call(A, "PUT", "/api/admin/tournament", { config: { bestOf: { default: 3, semis: 5, final: 5 }, ...config } });
const status = (s, extra = {}) => call(A, "POST", "/api/admin/tournament/status", { status: s, ...extra });
const view = (who = A) => call(who, "GET", "/api/tournament");
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM tournament");


const all = () => people;
const bv = async () => { const v = await view(); return v.brackets[0].bracket; };
const S = (b, name, slot = 0) => b.series.find((x) => x.roundName === name && x.slot === slot);
const set = (id, a, b) => call(A, "POST", `/api/admin/series/${id}`, { scoreA: a, scoreB: b });
const cookieOfTeam = (v, tid) => people.find((p) => v.teams.find((t) => t.id === tid)?.members.some((m) => m.rscId === p.rsc))?.c;
const fm = (v, f) => Object.fromEntries(v.brackets.map((b) => [b.id, f]));

// ===== 1. 8 teams, 3v3 =====
await call(A, "POST", "/api/admin/tournament", { name: "Double" });
await put({ ...D, teamSize: 3, signupType: "solo" });
await status("signups_open");
const ps = T("Veteran");
for (const p of ps) await call(p.c, "POST", "/api/tournament/signup");
await status("signups_closed"); await status("team_review");
let v = await view();
ok(v.brackets[0].teamCount === 8, "8 teams");
ok((await status("live", { formats: fm(v, "double") })).ok, "double elimination starts");
v = await view();
let b = v.brackets[0].bracket;
const count = (k) => b.series.filter((x) => x.bracket === k).length;
ok(v.brackets[0].format === "double" && b.double && count("W") === 7 && count("L") === 6 && count("GF") === 1, `7 upper, 6 lower, 1 grand final (${count("W")}/${count("L")}/${count("GF")})`);
ok(["Upper Quarterfinals", "Upper Semifinals", "Upper Final", "Lower Round 1", "Lower Round 2", "Lower Round 3", "Lower Final", "Grand Final"].every((n) => b.series.some((x) => x.roundName === n)), "round names");
const gf0 = S(b, "Grand Final");
ok(gf0.bestOf === 7 && gf0.adv === "a" && S(b, "Upper Final").bestOf === 5 && S(b, "Lower Final").bestOf === 5 && S(b, "Upper Quarterfinals").bestOf === 3 && S(b, "Lower Round 1").bestOf === 3, "lengths: Bo3 early, Bo5 upper/lower finals, Bo7 grand final");

// Player report + confirm on QF0; the loser drops to Lower Round 1.
let qf = S(b, "Upper Quarterfinals", 0);
const ca = cookieOfTeam(v, qf.teamA.id), cb = cookieOfTeam(v, qf.teamB.id);
ok((await call(ca, "POST", `/api/series/${qf.id}/report`, { us: 2, them: 1 })).ok && (await call(cb, "POST", `/api/series/${qf.id}/confirm`)).ok, "player report + confirm");
b = await bv();
ok(S(b, "Lower Round 1", 0).teamA?.id === qf.teamB.id, "QF loser dropped into Lower Round 1");
ok(S(b, "Upper Semifinals", 0).teamA?.id === qf.teamA.id, "QF winner advanced in upper");
for (const sl of [1, 2, 3]) await set(S(b, "Upper Quarterfinals", sl).id, 2, 0);
b = await bv();
ok(S(b, "Lower Round 1", 0).status === "ready" && S(b, "Lower Round 1", 1).status === "ready", "Lower Round 1 ready after all QFs");
await set(S(b, "Lower Round 1", 0).id, 2, 0); // QF0 loser wins
b = await bv();
const lr2team = S(b, "Lower Round 2", 0).teamB?.id;
ok(lr2team === qf.teamB.id, "lower winner moves to Lower Round 2");
// Admin flips QF0: old winner now drops; Lower Round 1 result is cleared and the old LR1 winner is pulled out of LR2.
ok((await set(qf.id, 0, 2)).ok, "admin flips QF0 winner");
b = await bv();
ok(S(b, "Lower Round 1", 0).teamA?.id === qf.teamA.id && S(b, "Lower Round 1", 0).status === "ready" && S(b, "Lower Round 1", 0).winner === null, "new loser in Lower Round 1, its old result cleared");
ok(S(b, "Lower Round 2", 0).teamB === null, "old lower winner pulled out of Lower Round 2");
ok(S(b, "Upper Semifinals", 0).teamA?.id === qf.teamB.id, "new winner in Upper Semifinals");
// Play the rest out: upper favours side a, lower favours side b.
for (let i = 0; i < 12; i++) {
  b = await bv();
  const r = b.series.filter((x) => x.status === "ready" && x.bracket !== "GF");
  if (!r.length) break;
  for (const x of r) await set(x.id, x.bracket === "W" ? (x.bestOf === 5 ? 3 : 2) : 0, x.bracket === "W" ? 0 : x.bestOf === 5 ? 3 : 2);
}
b = await bv();
let gf = S(b, "Grand Final");
ok(gf.status === "ready" && gf.teamA?.id === S(b, "Upper Final").winner && gf.teamB?.id === S(b, "Lower Final").winner, "grand final: upper winner (a) vs lower winner (b)");
v = await view();
const upC = cookieOfTeam(v, gf.teamA.id), loC = cookieOfTeam(v, gf.teamB.id);
ok((await view(upC)).me.series?.adv === "us" && (await view(loC)).me.series?.adv === "them", "series card knows who has the 1-0 start");
let r = await set(gf.id, 0, 4);
ok(r.status === 400 && /starts 1-0/.test(r.error), "admin: 0-4 rejected (upper team has the free game)", r);
ok((await set(gf.id, 4, 4)).status === 400 && (await set(gf.id, 3, 2)).status === 400, "4-4 and 3-2 rejected");
r = await call(loC, "POST", `/api/series/${gf.id}/report`, { us: 4, them: 0 });
ok(r.status === 400, "lower team can't report 4-0 (upper has at least 1)", r);
ok((await call(loC, "POST", `/api/series/${gf.id}/report`, { us: 4, them: 2 })).ok && (await call(upC, "POST", `/api/series/${gf.id}/confirm`)).ok, "lower team wins 4-2 (reported + confirmed)");
v = await view();
gf = S(v.brackets[0].bracket, "Grand Final");
ok(gf.scoreA === 2 && gf.scoreB === 4 && gf.winner === gf.teamB.id, "stored as upper 2 – lower 4");
ok(v.status === "complete" && v.brackets[0].status === "complete", "event complete after the grand final (no bracket reset)");
ok((await set(gf.id, 4, 1)).ok && (await view()).status === "complete", "admin can still change the grand final");
ok((await call(A, "POST", `/api/admin/series/${gf.id}`, { clear: true })).ok && (await view()).status === "live", "clearing the grand final reopens the event");
const upperFinalId = S(b, "Upper Final").id;
ok((await call(A, "POST", `/api/admin/series/${upperFinalId}`, { forfeit: "b" })).ok, "forfeit in upper final");
b = await bv();
ok(S(b, "Grand Final").teamA?.id === S(b, "Upper Final").teamA.id, "forfeit winner in the grand final");
reset();

// ===== 2. 1v1 with 5 players: upper byes skip empty lower slots =====
await call(A, "POST", "/api/admin/tournament", { name: "Double 5" });
await put({ ...D, teamSize: 1, signupType: "solo" });
await status("signups_open");
const five = T("Rival").slice(0, 5);
for (const p of five) await call(p.c, "POST", "/api/tournament/signup");
await status("signups_closed"); await status("team_review");
v = await view();
ok((await status("live", { formats: fm(v, "double") })).ok, "5 players: double starts");
b = await bv();
const real = b.series.filter((x) => x.status !== "bye");
ok(real.length === 8 && b.series.filter((x) => x.bracket === "L").length === 3, `8 real series, 3 lower (${real.length}, ${b.series.filter((x) => x.bracket === "L").length})`);
let played = 0;
for (let i = 0; i < 20; i++) {
  b = await bv();
  const r2 = b.series.filter((x) => x.status === "ready");
  if (!r2.length) break;
  for (const x of r2) { played++; await set(x.id, x.bracket === "GF" ? 1 : 0, x.bracket === "GF" ? 4 : Math.floor(x.bestOf / 2) + 1); }
}
v = await view();
ok(played === 8 && v.status === "complete", `played all 8 and finished (${played})`);
reset();

// ===== 3. 2 teams can't run double =====
await call(A, "POST", "/api/admin/tournament", { name: "Double 2" });
await put({ ...D, teamSize: 1, signupType: "solo" });
await status("signups_open");
for (const p of five.slice(0, 2)) await call(p.c, "POST", "/api/tournament/signup");
await status("signups_closed"); await status("team_review");
v = await view();
r = await status("live", { formats: fm(v, "double") });
ok(r.status === 400 && /3 to 8/.test(r.error), "2 players: double rejected", r);
reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
