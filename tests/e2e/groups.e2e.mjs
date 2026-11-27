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
let AUTO = true; // admin edits that would wipe Swiss/group results need confirm: true; tests confirm unless they are checking the warning
const call = async (who, method, p, body) => { const x = await call0(who, method, p, body); if (AUTO && x.status === 409 && x.needsConfirm) return call0(who, method, p, { ...body, confirm: true }); return x; };
const call0 = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
const { s: sheetId } = sql("SELECT contracts_sheet_id s FROM settings")[0];
const csv = await (await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=Contracts`)).text();
const rows = csv.split("\n").slice(1).map((l) => l.split('","').map((x) => x.replace(/"/g, ""))).filter((r) => /^RSC\d+$/.test(r[0]) && Number(r[5]) > 0).slice(0, 25);
const people = rows.map((r, i) => ({ d: String(994000000000000001n + BigInt(i)), rsc: r[0], mmr: Number(r[5]) }));
sql(people.map((p) => `INSERT INTO links (discord_id, rsc_id) VALUES ('${p.d}','${p.rsc}')`).join(";"));
people.forEach((p) => (p.c = mint(p.d)));
const A = mint("998000000000000001");
const iso = (s) => new Date(Date.now() + s * 1000).toISOString();
let st = Math.ceil((Date.now() + 7200e3) / 1800e3) * 1800e3;
const h = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
while (h(st) < 12) st += 1800e3; st = Date.parse(__D.startTime);
await call(A, "POST", "/api/admin/tournament", { name: "Groups" });
await call(A, "PUT", "/api/admin/tournament", { config: { bestOf: { default: 3, semis: 5, final: 5 }, startTime: new Date(st).toISOString(), signupClose: __D.signupClose, withdrawDeadline: __D.withdrawDeadline, checkinOpen: __D.checkinOpen, checkinClose: __D.checkinClose, signupType: "solo", teamSize: 3 } });
const status = (s, extra = {}) => call(A, "POST", "/api/admin/tournament/status", { status: s, ...extra });
await status("signups_open");
for (const p of people.slice(0, 24)) await call(p.c, "POST", "/api/tournament/signup");
await status("signups_closed");
await status("team_review");
let v = await call(A, "GET", "/api/tournament");
ok(v.teams.length === 8, "8 teams after review", v.teams.length);
// 7 teams → groups refused
const dropT = v.teams[7];
const ids7 = dropT.members.map((m) => m.rscId);
for (const id of ids7) await call(A, "POST", "/api/admin/review/bench", { rscId: id });
let r = await status("live", { format: "groups" });
ok(r.status === 400, "groups refused unless exactly 8 teams", r);
for (const id of ids7) await call(A, "POST", "/api/admin/review/place", { rscId: id, teamId: dropT.id });
r = await status("live", { format: "groups" });
ok(r.ok, "groups start with 8 teams", r);
v = await call(A, "GET", "/api/tournament");
const b = v.bracket;
ok(v.brackets[0].format === "groups" && b.groups?.length === 2, "format groups, 2 group tables");
const cookieOf0 = (tid) => people.find((p) => p.rsc === v.teams.find((t) => t.id === tid).members[0].rscId).c;
const mmr = new Map(people.map((p) => [p.rsc, p.mmr]));
const avg = (tid) => { const t = v.teams.find((x) => x.id === tid); return t.members.reduce((s, m) => s + mmr.get(m.rscId), 0) / t.members.length; };
const gAvg = (g) => g.table.reduce((s, r) => s + avg(r.id), 0) / 4;
// brute-force the best possible gap
const all = v.teams.map((t) => avg(t.id)); const tot = all.reduce((a, c) => a + c, 0); let bestGap = Infinity;
for (let m = 0; m < 256; m++) { const pick = all.filter((_, i) => m & (1 << i)); if (pick.length === 4) bestGap = Math.min(bestGap, Math.abs(2 * pick.reduce((a, c) => a + c, 0) - tot) / 4); }
ok(Math.abs(gAvg(b.groups[0]) - gAvg(b.groups[1])) <= bestGap + 1e-6, `groups balanced by avg MMR (${gAvg(b.groups[0]).toFixed(1)} vs ${gAvg(b.groups[1]).toFixed(1)}, best gap ${bestGap.toFixed(2)})`);
const G = b.series.filter((s) => s.bracket === "G"), W = b.series.filter((s) => s.bracket === "W");
ok(G.length === 12 && G.every((s) => s.bestOf === 3 && s.fixed && s.status === "ready"), "12 three-game group series open");
let bad = await call(cookieOf0(G[0].teamA.id), "POST", `/api/series/${G[0].id}/report`, { us: 2, them: 0 });
ok(bad.status === 400 && /all 3 games/.test(bad.error), "2-0 rejected in a 3-game series", bad);
ok(W.length === 3 && W.every((s) => s.bestOf === 5 && s.status === "waiting"), "Bo5 semis + final waiting");
// a player sees one of their group series; report + confirm via players
const teamOf = (tid) => v.teams.find((t) => t.id === tid);
const cookieOf = (tid) => people.find((p) => p.rsc === teamOf(tid).members[0].rscId).c;
const play = async (s, winA) => { await call(cookieOf(s.teamA.id), "POST", `/api/series/${s.id}/report`, { us: winA ? 2 : 1, them: winA ? 1 : 2 }); return call(cookieOf(s.teamB.id), "POST", `/api/series/${s.id}/confirm`); };
const me1 = (await call(cookieOf(G[0].teamA.id), "GET", "/api/tournament")).me;
ok(me1.series && /Group/.test(me1.series.roundName), "player sees a group series card", me1.series);
// Group A: team listed first in round-robin positions wins all (A wins every match where it's teamA in pos order)
const playTB = async (grp) => { for (let k = 0; k < 2; k++) { const vv = await call(A, "GET", "/api/tournament"); const tb = vv.bracket.series.filter((x) => x.bracket === "G" && x.grp === grp && x.round === 4 && x.status === "ready").sort((a, b) => a.slot - b.slot)[0]; if (tb) await call(A, "POST", `/api/admin/series/${tb.id}`, { scoreA: 1, scoreB: 0 }); } };
for (const s of G.filter((x) => x.grp === "A")) ok((await play(s, true)).ok, `A ${s.roundName} played`);
await playTB("A");
v = await call(A, "GET", "/api/tournament");
let semis = v.bracket.series.filter((s) => s.bracket === "W" && s.round === 1).sort((x, y) => x.slot - y.slot);
const tA = v.bracket.groups.find((g) => g.name === "A").table;
ok(v.bracket.groups[0].done && semis[0].teamA?.id === tA[0].id && semis[1].teamB?.id === tA[1].id && !semis[0].teamB && !semis[1].teamA, "group A done → A1 in semi 1, A2 in semi 2; semis still waiting on B");
for (const s of G.filter((x) => x.grp === "B")) await play(s, false);
await playTB("B");
v = await call(A, "GET", "/api/tournament");
semis = v.bracket.series.filter((s) => s.bracket === "W" && s.round === 1).sort((x, y) => x.slot - y.slot);
const tB = v.bracket.groups.find((g) => g.name === "B").table;
ok(semis[0].teamB?.id === tB[1].id && semis[1].teamA?.id === tB[0].id && semis.every((s) => s.status === "ready"), "A1 v B2 and B1 v A2 ready");
ok(semis.every((s) => s.teamA.grp !== s.teamB.grp), "semis never pair teams from the same group");
// Edit a group-A result as admin so standings change → semis reset
const gA = v.bracket.series.filter((s) => s.bracket === "G" && s.grp === "A");
const top = tA[0].id;
const topMatches = gA.filter((s) => s.teamA.id === top || s.teamB.id === top);
// Semi 1 played first
await call(A, "POST", `/api/admin/series/${semis[0].id}`, { scoreA: 3, scoreB: 1 });
AUTO = false;
{ const m0 = topMatches[0]; const w = await call(A, "POST", `/api/admin/series/${m0.id}`, m0.teamA.id === top ? { scoreA: 0, scoreB: 3 } : { scoreA: 3, scoreB: 0 });
  ok(w.status === 409 && w.needsConfirm && /playoff result/.test(w.error), "changing a group result after the semis were played warns first", w); }
AUTO = true;
for (const s of topMatches) await call(A, "POST", `/api/admin/series/${s.id}`, s.teamA.id === top ? { scoreA: 0, scoreB: 3 } : { scoreA: 3, scoreB: 0 });
await playTB("A");
v = await call(A, "GET", "/api/tournament");
const newA = v.bracket.groups.find((g) => g.name === "A").table;
const s1 = v.bracket.series.find((s) => s.id === semis[0].id);
ok(newA[0].id !== top && s1.teamA?.id === newA[0].id && s1.status === "ready" && s1.winner === null, "changed group result re-seeds semis and clears the stale semi result", { s1 });
// finish playoffs
semis = v.bracket.series.filter((s) => s.bracket === "W" && s.round === 1);
for (const s of semis) await call(A, "POST", `/api/admin/series/${s.id}`, { scoreA: 3, scoreB: 2 });
v = await call(A, "GET", "/api/tournament");
const fin = v.bracket.series.find((s) => s.bracket === "W" && s.round === 2);
ok(fin.status === "ready" && fin.roundName === "Final", "final ready");
ok((await call(A, "POST", `/api/admin/series/${fin.id}`, { scoreA: 2, scoreB: 3 })).ok, "final Bo5 scored 2–3");
ok((await call(A, "GET", "/api/tournament")).status === "complete", "tournament complete after final (not after groups)");
r = await status("team_review");
ok(r.status === 400, "reopening a complete event needs the name");
r = await status("team_review", { confirmName: "Groups" });
ok(r.ok && !(await call(A, "GET", "/api/tournament")).bracket, "back to review clears groups");
r = await status("live", { format: "groups" });

// ===== tiebreaker: rebuild groups, make group A a 3-way cycle with equal games =====
await status("team_review");
r = await status("live", { format: "groups" });
v = await call(A, "GET", "/api/tournament");
const GA = v.bracket.series.filter((s) => s.bracket === "G" && s.grp === "A");
const order = v.bracket.groups.find((g) => g.name === "A").table.map((x) => x.id); // draw order
const [T0, T1, T2, T3] = order;
const res = (x, y) => { // returns [winner, sweep]
  if (x === T0 || y === T0) return [T0, true];
  const cyc = [[T1, T2], [T2, T3], [T3, T1]]; const w = cyc.find(([a, b]) => (a === x && b === y) || (a === y && b === x))[0]; return [w, false];
};
for (const s of GA) { const [w, sweep] = res(s.teamA.id, s.teamB.id); const [hi, lo] = sweep ? [3, 0] : [2, 1]; await call(A, "POST", `/api/admin/series/${s.id}`, w === s.teamA.id ? { scoreA: hi, scoreB: lo } : { scoreA: lo, scoreB: hi }); }
v = await call(A, "GET", "/api/tournament");
let gX = v.bracket.groups.find((g) => g.name === "A");
let tbs = v.bracket.series.filter((s) => s.bracket === "G" && s.grp === "A" && s.round === 4).sort((x, y) => x.slot - y.slot);
ok(gX.tie?.join() === [T1, T2, T3].join() && !gX.done, "3-way tie for 2nd detected", gX);
ok(tbs.length === 2 && tbs[0].teamA.id === T2 && tbs[0].teamB.id === T3 && tbs[0].status === "ready" && tbs[1].teamA.id === T1 && !tbs[1].teamB && tbs[0].bestOf === 1, "tiebreaker 1: T2 v T3 (1 game); tiebreaker 2 waits with T1");
semis = v.bracket.series.filter((s) => s.bracket === "W" && s.round === 1).sort((x, y) => x.slot - y.slot);
ok(semis[0].teamA?.id === undefined || semis[0].teamA === null, "semis wait for the tiebreaker");
ok((await call(A, "POST", `/api/admin/series/${tbs[0].id}`, { scoreA: 1, scoreB: 0 })).ok, "tiebreaker 1 scored 1-0");
v = await call(A, "GET", "/api/tournament");
tbs = v.bracket.series.filter((s) => s.bracket === "G" && s.grp === "A" && s.round === 4).sort((x, y) => x.slot - y.slot);
ok(tbs[1].teamB?.id === T2 && tbs[1].status === "ready", "T2 advances to tiebreaker 2");
await call(A, "POST", `/api/admin/series/${tbs[1].id}`, { scoreA: 0, scoreB: 1 });
v = await call(A, "GET", "/api/tournament");
gX = v.bracket.groups.find((g) => g.name === "A");
ok(gX.done && gX.table.map((x) => x.id).join() === [T0, T2, T1, T3].join(), "after tiebreakers: T0, T2, T1, T3");
semis = v.bracket.series.filter((s) => s.bracket === "W" && s.round === 1).sort((x, y) => x.slot - y.slot);
ok(semis[0].teamA?.id === T0 && semis[1].teamB?.id === T2, "A1 and A2 placed in semis");
// change a cycle result so the tie disappears → tiebreakers removed, A2 recomputed
const s23 = GA.find((s) => [s.teamA.id, s.teamB.id].includes(T2) && [s.teamA.id, s.teamB.id].includes(T3));
await call(A, "POST", `/api/admin/series/${s23.id}`, s23.teamA.id === T2 ? { scoreA: 3, scoreB: 0 } : { scoreA: 0, scoreB: 3 });
v = await call(A, "GET", "/api/tournament");
gX = v.bracket.groups.find((g) => g.name === "A");
ok(!gX.tie && !v.bracket.series.some((s) => s.bracket === "G" && s.grp === "A" && s.round === 4) && gX.table[1].id === T2, "tie gone → tiebreakers removed, T2 2nd on games");

// ===== team names =====
r = await status("team_review");
v = await call(A, "GET", "/api/tournament");
const words = v.teams.flatMap((t) => t.name.split(" "));
ok(new Set(words).size === words.length, "generated names share no words");
const mt = v.teams[0], mc = cookieOf0(mt.id);
let meX = (await call(mc, "GET", "/api/tournament")).me;
ok(meX.canRename, "team member can rename during review");
ok((await call(mc, "POST", "/api/tournament/team/name", { name: "Sh1t Show" })).status === 400, "profane name rejected");
ok((await call(mc, "POST", "/api/tournament/team/name", { name: "Way Too Long Name!" })).status === 400, ">16 chars rejected");
ok((await call(mc, "POST", "/api/tournament/team/name", { name: v.teams[1].name.toUpperCase() })).status === 400, "duplicate name rejected");
r = await call(mc, "POST", "/api/tournament/team/name", { name: "Flip Reset Gang" });
ok(r.ok && (await call(A, "GET", "/api/tournament")).teams.find((t) => t.id === mt.id).name === "Flip Reset Gang", "rename saved");
r = await call(mc, "POST", "/api/tournament/team/name", { name: "" });
ok(r.ok && /^\w+ \w+$/.test(r.name), `blank → random (${r.name})`);
ok((await call(A, "POST", `/api/admin/teams/${mt.id}/name`, { name: "Admin Pick" })).ok, "admin rename");
await status("live", { format: "single" });
ok((await call(mc, "POST", "/api/tournament/team/name", { name: "Late" })).status === 400 && !(await call(mc, "GET", "/api/tournament")).me.canRename, "names locked once bracket starts");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
