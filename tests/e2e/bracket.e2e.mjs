import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const __D = (() => { const H = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
  const fwd = (m) => { while (H(m) < 12) m += 1800e3; return m; }; const now = Date.now(); const slot = Math.floor(now / 1800e3) * 1800e3;
  let open = slot; while (H(open) < 12) open -= 1800e3; const close = fwd(slot + 3600e3), cc = fwd(slot + 3600e3), start = fwd(Math.max(close, cc) + 3600e3);
  const I = (m) => new Date(m).toISOString(); return { startTime: I(start), signupClose: I(close), withdrawDeadline: I(close), checkinOpen: I(open), checkinClose: I(cc) }; })();

const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString())[0].results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };

for (let i = 0; i < 60 && !(await fetch(B + "/api/me").then(() => true).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 500));
const sheetId = sql("SELECT contracts_sheet_id s FROM settings")[0].s;
const csv = await (await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=Contracts`)).text();
const rows = csv.split("\n").slice(1).map((l) => l.split('","').map((x) => x.replace(/"/g, "")));
const players = rows.filter((r) => /^RSC\d+$/.test(r[0]) && Number(r[5]) > 0 && r[9]).slice(0, 15).map((r, i) => ({ d: String(997000000000000001n + BigInt(i)), rsc: r[0] }));
sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM reports; DELETE FROM series; DELETE FROM teams; DELETE FROM brackets; DELETE FROM signups; DELETE FROM tournament; DELETE FROM links");
sql(players.map((p) => `INSERT INTO links (discord_id, rsc_id) VALUES ('${p.d}','${p.rsc}')`).join(";"));
const A = mint("998000000000000001");
const C = new Map(players.map((p) => [p.rsc, mint(p.d)]));
const iso = (s) => new Date(Date.now() + s * 1000).toISOString();
const view = () => call(A, "GET", "/api/tournament");
const st = (s) => call(A, "POST", "/api/admin/tournament/status", { status: s });
const memberOf = (v, teamId) => v.teams.find((t) => t.id === teamId).members.filter((m) => !m.pending).map((m) => m.rscId);
const ck = (v, teamId) => C.get(memberOf(v, teamId)[0]);

await call(A, "POST", "/api/admin/tournament", { name: "Bracket Test" });
await call(A, "PUT", "/api/admin/tournament", { config: { startTime: __D.startTime, signupClose: __D.signupClose, withdrawDeadline: __D.withdrawDeadline, checkinOpen: __D.checkinOpen, checkinClose: __D.checkinClose, bestOf: { default: 3, semis: 5, final: 7 } } });
await st("signups_open");
for (const p of players) await call(C.get(p.rsc), "POST", "/api/tournament/signup");
await st("signups_closed");
ok((await st("live")).status === 400, "can't go live from check-in");
await st("team_review");
let v = await view();
ok(v.teams.length === 5, "5 teams built", v.teams.length);

// issues block go-live
const benched = memberOf(v, v.teams[0].id)[0];
await call(A, "POST", "/api/admin/review/bench", { rscId: benched });
let r = await st("live");
ok(r.status === 400 && /issues/.test(r.error), "go-live blocked while a team has issues", r);
await call(A, "POST", "/api/admin/review/place", { rscId: benched, teamId: v.teams[0].id });
await call(A, "PUT", "/api/admin/tournament", { config: { format: "double" } }); // locked in review
ok((await st("live")).ok, "go live");
v = await view();
ok(v.status === "live" && v.bracket.series.length === 7 && v.bracket.rounds === 3, "8-slot bracket: 7 series, 3 rounds", { s: v.bracket?.series.length });
const byes = v.bracket.series.filter((s) => s.status === "bye");
ok(byes.length === 3, "3 byes");
const r1 = v.bracket.series.filter((s) => s.round === 1 && s.status === "ready");
ok(r1.length === 1 && r1[0].bestOf === 3, "1 playable R1 series, Bo3");
const semis = v.bracket.series.filter((s) => s.round === 2);
ok(semis.every((s) => s.bestOf === 5) && semis.filter((s) => s.status === "ready").length === 1, "semis Bo5, one already ready (two byes met)");
ok(v.teams.every((t) => true) && (await call(C.get(players[0].rsc), "GET", "/api/tournament")).bracket.series.length === 7, "public bracket visible");

// --- R1: report, wrong team confirm, opponent confirm ---
const m1 = r1[0];
const A1 = ck(v, m1.teamA.id), B1 = ck(v, m1.teamB.id);
ok((await call(A1, "POST", `/api/series/${m1.id}/report`, { us: 3, them: 0 })).status === 400, "invalid Bo3 score rejected");
const outsider = C.get(memberOf(v, v.teams.find((t) => t.id !== m1.teamA.id && t.id !== m1.teamB.id).id)[0]);
ok((await call(outsider, "POST", `/api/series/${m1.id}/report`, { us: 2, them: 0 })).status === 403, "outsider can't report");
ok((await call(A1, "POST", `/api/series/${m1.id}/report`, { us: 2, them: 1 })).ok, "team A reports 2-1");
ok((await call(B1, "POST", `/api/series/${m1.id}/report`, { us: 2, them: 0 })).status === 409, "second report blocked while pending");
ok((await call(A1, "POST", `/api/series/${m1.id}/confirm`)).status === 403, "reporter can't self-confirm");
let mb = (await call(B1, "GET", "/api/tournament")).me.series;
ok(mb && mb.report.status === "pending" && !mb.report.byUs && mb.report.us === 1 && mb.report.them === 2, "opponent sees report from their perspective (1-2)", mb);
ok((await call(A1, "POST", `/api/series/${m1.id}/retract`)).ok, "reporter retracts");
await call(B1, "POST", `/api/series/${m1.id}/report`, { us: 1, them: 2 });
ok((await call(A1, "POST", `/api/series/${m1.id}/confirm`)).ok, "B reports 1-2, A confirms");
v = await view();
let s1 = v.bracket.series.find((s) => s.id === m1.id);
ok(s1.status === "complete" && s1.winner === m1.teamA.id && s1.scoreA === 2 && s1.scoreB === 1, "R1 complete, A won 2-1");
const nextOf = (s) => v.bracket.series.find((x) => x.round === s.round + 1 && x.slot === Math.floor(s.slot / 2));
let sf = nextOf(s1);
ok([sf.teamA?.id, sf.teamB?.id].includes(m1.teamA.id) && sf.status === "ready", "winner advanced to semis, semi ready");

// --- dispute → admin override ---
const sfOther = v.bracket.series.find((s) => s.round === 2 && s.id !== sf.id);
const DA = ck(v, sfOther.teamA.id), DB = ck(v, sfOther.teamB.id);
await call(DA, "POST", `/api/series/${sfOther.id}/report`, { us: 3, them: 2 });
ok((await call(DB, "POST", `/api/series/${sfOther.id}/dispute`)).ok, "opponent disputes");
ok((await call(DA, "POST", `/api/series/${sfOther.id}/report`, { us: 3, them: 1 })).status === 409, "can't re-report while disputed");
v = await view();
ok(v.bracket.series.find((s) => s.id === sfOther.id).report.status === "disputed", "dispute visible to admin");
ok((await call(A, "POST", `/api/admin/series/${sfOther.id}`, { scoreA: 1, scoreB: 3 })).ok, "admin overrides 1-3");
v = await view();
let fin = v.bracket.series.find((s) => s.round === 3);
ok(v.bracket.series.find((s) => s.id === sfOther.id).winner === sfOther.teamB.id && [fin.teamA?.id, fin.teamB?.id].includes(sfOther.teamB.id), "override winner advanced to final");

// --- forfeit in other semi ---
sf = v.bracket.series.find((s) => s.id === sf.id);
ok((await call(A, "POST", `/api/admin/series/${sf.id}`, { forfeit: "b" })).ok, "admin forfeit");
v = await view();
fin = v.bracket.series.find((s) => s.round === 3);
ok(fin.status === "ready" && fin.bestOf === 7, "final ready, Bo7");

// --- final via players → complete ---
await call(ck(v, fin.teamA.id), "POST", `/api/series/${fin.id}/report`, { us: 4, them: 3 });
await call(ck(v, fin.teamB.id), "POST", `/api/series/${fin.id}/confirm`);
v = await view();
ok(v.status === "complete", "final confirmed → tournament complete", v.status);
ok((await call(ck(v, fin.teamA.id), "POST", `/api/series/${fin.id}/report`, { us: 4, them: 0 })).status === 400, "no reporting after complete");

// --- admin changes an early result → downstream resets ---
const sfB = v.bracket.series.find((s) => s.id === sfOther.id);
ok((await call(A, "POST", `/api/admin/series/${sfOther.id}`, { scoreA: 3, scoreB: 0 })).ok, "admin flips semi winner after final was played");
v = await view();
fin = v.bracket.series.find((s) => s.round === 3);
ok(v.status === "live" && fin.status === "ready" && fin.winner === null && [fin.teamA?.id, fin.teamB?.id].includes(sfB.teamA.id) && ![fin.teamA?.id, fin.teamB?.id].includes(sfB.teamB.id),
  "final reset, new semi winner placed, tournament back to live", { st: v.status, fin });
// rescoring without changing winner keeps downstream
await call(A, "POST", `/api/admin/series/${fin.id}`, { scoreA: 4, scoreB: 1 });
ok((await call(A, "POST", `/api/admin/series/${sfOther.id}`, { scoreA: 3, scoreB: 2 })).ok, "rescore semi, same winner");
v = await view();
ok(v.bracket.series.find((s) => s.round === 3).status === "complete" && v.status === "complete", "same-winner rescore keeps final result");
// clear
await call(A, "POST", `/api/admin/series/${m1.id}`, { clear: true });
v = await view();
ok(v.bracket.series.find((s) => s.id === m1.id).status === "ready" && v.bracket.series.filter((s) => s.round >= 2).some((s) => s.status !== "complete") && v.status === "live", "clear R1 cascades through semis/final");
ok((await call(A, "POST", `/api/admin/series/${byes[0].id}`, { scoreA: 2, scoreB: 0 })).status === 400, "byes not editable");

// --- reset to team review ---
ok((await st("team_review")).ok, "back to team review");
v = await view();
ok(v.bracket === null && v.teams.length === 5, "bracket deleted, teams kept");

// --- 2 teams = just a final ---
for (const t of v.teams.slice(2)) await call(A, "DELETE", `/api/admin/review/teams/${t.id}`);
await st("live"); v = await view();
ok(v.bracket.series.length === 1 && v.bracket.series[0].roundName === "Final" && v.bracket.series[0].bestOf === 7, "2 teams → single Bo7 final");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
