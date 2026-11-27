import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString())[0].results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
let AUTO = true; // admin edits that would wipe Swiss/group results need confirm: true; tests confirm unless they are checking the warning
const call = async (who, method, p, body) => { const x = await call0(who, method, p, body); if (AUTO && x.status === 409 && x.needsConfirm) return call0(who, method, p, { ...body, confirm: true }); return x; };
const call0 = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const D = (() => { const H = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
  const fwd = (m) => { while (H(m) < 12) m += 1800e3; return m; }; const slot = Math.floor(Date.now() / 1800e3) * 1800e3;
  let open = slot; while (H(open) < 12) open -= 1800e3; const close = fwd(slot + 3600e3), start = fwd(close + 3600e3);
  const I = (m) => new Date(m).toISOString(); return { startTime: I(start), signupClose: I(close), withdrawDeadline: I(close), checkinOpen: I(open), checkinClose: I(close) }; })();

const { s: sheetId } = sql("SELECT contracts_sheet_id s FROM settings")[0];
const csv = await (await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=Contracts`)).text();
const rows = csv.split("\n").slice(1).map((l) => l.split('","').map((x) => x.replace(/"/g, ""))).filter((r) => /^RSC\d+$/.test(r[0]) && Number(r[5]) > 0 && r[9]);
const want = { Veteran: 24, Rival: 16 };
let n = 0; const people = [];
for (const [tier, k] of Object.entries(want)) for (const r of rows.filter((x) => x[9] === tier).slice(0, k)) people.push({ d: String(993000000000000001n + BigInt(n++)), rsc: r[0], tier, mmr: Number(r[5]) });
sql(people.map((p) => `INSERT INTO links (discord_id, rsc_id) VALUES ('${p.d}','${p.rsc}')`).join(";"));
people.forEach((p) => (p.c = mint(p.d)));
const T = (tier) => people.filter((p) => p.tier === tier);
const A = mint("998000000000000001");
const put = (config) => call(A, "PUT", "/api/admin/tournament", { config });
const status = (s, extra = {}) => call(A, "POST", "/api/admin/tournament/status", { status: s, ...extra });
const view = (who = A) => call(who, "GET", "/api/tournament");
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM tournament");


const bv = async () => (await view()).brackets[0].bracket;
const set = (id, a, b) => call(A, "POST", `/api/admin/series/${id}`, { scoreA: a, scoreB: b });
const fm = (v, f) => Object.fromEntries(v.brackets.map((b) => [b.id, f]));
const cookieOfTeam = (v, tid) => people.find((p) => v.teams.find((t) => t.id === tid)?.members.some((m) => m.rscId === p.rsc))?.c;
const setup = async (name, cfg, players) => {
  await call(A, "POST", "/api/admin/tournament", { name });
  const r = await put({ ...D, bestOf: { default: 5, semis: 5, final: 7, swiss: 5 }, ...cfg });
  await status("signups_open");
  for (const p of players) await call(p.c, "POST", "/api/tournament/signup");
  await status("signups_closed"); await status("team_review");
  return r;
};
// Play every ready Swiss series: side a wins 3-1 unless `pick` says otherwise.
const playSwissRound = async (pick = () => "a") => { const b = await bv(); for (const x of b.series.filter((s) => s.bracket === "S" && s.status === "ready")) { const w = pick(x); await set(x.id, w === "a" ? 3 : 1, w === "a" ? 1 : 3); } };

// ===== defaults =====
await call(A, "POST", "/api/admin/tournament", { name: "Defaults" });
let v = await view();
ok(JSON.stringify(v.config.bestOf) === JSON.stringify({ default: 5, semis: 5, final: 7, swiss: 3 }) && v.config.groupSeries === "fixed3", "new event defaults: Bo5 early/semis, Bo7 final, Bo3 Swiss, fixed-3 groups", v.config.bestOf);
ok((await put({ bestOf: { default: 1 } })).ok && (await put({ bestOf: { swiss: 2 } })).status === 400, "Bo1 allowed, Bo2 rejected");
reset();

// ===== 1. Swiss, 8 teams (3v3) =====
await setup("Swiss 8", { teamSize: 3, signupType: "solo" }, T("Veteran"));
v = await view();
ok(v.brackets[0].teamCount === 8, "8 teams");
ok((await status("live", { formats: fm(v, "swiss") })).ok, "Swiss starts with 8 teams");
let b = await bv();
const S = (r) => b.series.filter((x) => x.bracket === "S" && x.round === r);
ok(S(1).length === 4 && S(1).every((x) => x.bestOf === 5 && x.status === "ready" && x.roundName === "Swiss Round 1" && x.pool === "0-0"), "round 1: 4 Bo5 series, 0-0 pool");
ok(b.series.filter((x) => x.bracket === "W").length === 3 && b.series.filter((x) => x.bracket === "W" && x.round === 1).every((x) => !x.teamA && !x.teamB), "empty 4-team playoff (semis + final)");
ok(b.swiss?.wins === 2 && b.swiss?.losses === 2 && b.swiss.table.length === 8, "standings: 2 wins to advance, 2 losses out");
let x0 = S(1)[0];
let r = await set(x0.id, 2, 1);
ok(r.status === 400, "2-1 rejected in a Bo5", r);
// player report + confirm
const ca = cookieOfTeam(v, x0.teamA.id), cb = cookieOfTeam(v, x0.teamB.id);
ok((await call(ca, "POST", `/api/series/${x0.id}/report`, { us: 3, them: 2 })).ok && (await call(cb, "POST", `/api/series/${x0.id}/confirm`)).ok, "player report + confirm in Swiss");
b = await bv();
ok(S(2).length === 0, "round 2 waits until round 1 is fully reported");
await playSwissRound();
b = await bv();
ok(S(2).length === 4 && S(2).filter((x) => x.pool === "1-0").length === 2 && S(2).filter((x) => x.pool === "0-1").length === 2, "round 2 paired: two 1-0 series, two 0-1 series");
const r1pairs = new Set(S(1).map((x) => [x.teamA.id, x.teamB.id].sort().join()));
ok(S(2).every((x) => !r1pairs.has([x.teamA.id, x.teamB.id].sort().join())), "no rematches in round 2");
ok(S(2).every((x) => x.teamA && x.teamB), "round 2 series have both teams");
await playSwissRound();
b = await bv();
ok(S(3).length === 2 && S(3).every((x) => x.pool === "1-1"), "round 3: only the two 1-1 series");
ok(b.swiss.table.filter((t) => t.status === "advanced").length === 2 && b.swiss.table.filter((t) => t.status === "eliminated").length === 2, "2-0 teams advanced, 0-2 teams out");
ok(b.series.filter((x) => x.bracket === "W" && x.round === 1).every((x) => !x.teamA), "playoff still empty mid-Swiss");
await playSwissRound();
b = await bv();
ok(b.swiss.finished && b.swiss.table.slice(0, 4).every((t) => t.status === "advanced"), "Swiss done: 4 advanced at the top");
let semis = b.series.filter((x) => x.bracket === "W" && x.round === 1).sort((p, q) => p.slot - q.slot);
const seeds = b.swiss.table.slice(0, 4).map((t) => t.id);
ok(semis[0].teamA?.id === seeds[0] && semis[0].teamB?.id === seeds[3] && semis[1].teamA?.id === seeds[1] && semis[1].teamB?.id === seeds[2], "playoff seeded 1v4, 2v3 from Swiss order");
ok(b.swiss.table[0].l === 0 && b.swiss.table[2].l === 1, "seeding: 2-0 teams above 2-1 teams");
// Admin flips a round-1 winner → later rounds re-paired, playoff emptied
x0 = S(1)[1];
AUTO = false;
let w = await set(x0.id, 1, 3);
ok(w.status === 409 && w.needsConfirm && /later Swiss rounds \(6 series, 6 already scored\)/.test(w.error), "flipping a Swiss winner warns what will be re-paired", w);
ok((await bv()).series.filter((x) => x.bracket === "S" && x.round === 3).length > 0, "…and nothing changed yet");
w = await call(A, "POST", `/api/admin/series/${x0.id}`, { clear: true });
ok(w.status === 409 && w.needsConfirm, "clearing it warns too", w);
AUTO = true;
ok((await set(x0.id, 1, 3)).ok, "admin flips a round 1 result");
b = await bv();
ok(S(2).length === 4 && S(3).length === 0 && S(2).every((x) => x.status === "ready" && !x.winner), "rounds 2+ re-paired from scratch");
ok(b.series.filter((x) => x.bracket === "W").every((x) => !x.teamA && !x.teamB), "playoff emptied");
// score-only change in round 1 keeps round 2
ok((await set(x0.id, 2, 3)).ok && (await bv()).series.filter((x) => x.bracket === "S" && x.round === 2).length === 4, "score-only change keeps round 2");
await playSwissRound(); await playSwissRound();
b = await bv();
ok(b.swiss.finished, "Swiss finished again");
for (let i = 0; i < 3; i++) { b = await bv(); for (const x of b.series.filter((s) => s.bracket === "W" && s.status === "ready")) await set(x.id, Math.floor(x.bestOf / 2) + 1, 0); }
v = await view();
const fin = v.brackets[0].bracket.series.find((x) => x.bracket === "W" && x.round === 2);
ok(fin.bestOf === 7 && semis.every((x) => x.bestOf === 5), "semis Bo5, final Bo7");
ok(v.status === "complete", "event complete after the playoff final");
reset();

// ===== 2. Swiss, 16 players (1v1) =====
await setup("Swiss 16", { teamSize: 1, signupType: "solo" }, T("Rival"));
v = await view();
ok((await status("live", { formats: fm(v, "swiss") })).ok, "Swiss starts with 16");
let rounds = 0;
for (let i = 0; i < 8; i++) { b = await bv(); const ready = b.series.filter((x) => x.bracket === "S" && x.status === "ready"); if (!ready.length) break; rounds++; await playSwissRound(() => (Math.random() < 0.5 ? "a" : "b")); }
b = await bv();
ok(b.swiss.wins === 3 && b.swiss.finished && rounds <= 5 && rounds >= 3, `3 wins to advance; finished in ${rounds} rounds (max 5)`);
ok(b.swiss.table.filter((t) => t.status === "advanced").length === 8 && b.swiss.table.filter((t) => t.status === "eliminated").length === 8, "8 advance, 8 out");
const qf = b.series.filter((x) => x.bracket === "W" && x.round === 1);
ok(qf.length === 4 && qf.every((x) => x.teamA && x.teamB && x.bestOf === 5 && x.status === "ready"), "8-team playoff seeded (quarterfinals Bo5)");
const allPairs = b.series.filter((x) => x.bracket === "S").map((x) => [x.teamA.id, x.teamB.id].sort().join());
ok(new Set(allPairs).size === allPairs.length, "no rematches across all Swiss rounds");
reset();

// ===== 3. wrong size =====
await setup("Swiss 9", { teamSize: 1, signupType: "solo" }, T("Rival").slice(0, 9));
v = await view();
r = await status("live", { formats: fm(v, "swiss") });
ok(r.status === 400 && /8 or 16/.test(r.error), "9 players: Swiss rejected", r);
reset();

// ===== 4. Groups, best of 5 =====
await setup("Groups Bo5", { teamSize: 1, signupType: "solo", groupSeries: "bo5" }, T("Rival").slice(0, 8));
v = await view();
ok((await status("live", { formats: fm(v, "groups") })).ok, "groups start (Bo5 series)");
b = await bv();
const g = b.series.filter((x) => x.bracket === "G");
ok(g.length === 12 && g.every((x) => x.bestOf === 5 && !x.fixed), "12 group series, Bo5 (not fixed)");
ok((await set(g[0].id, 2, 1)).status === 400 && (await set(g[0].id, 3, 1)).ok, "3-1 valid, 2-1 rejected");
ok((await call(A, "POST", `/api/admin/series/${g[1].id}`, { forfeit: "b" })).ok, "forfeit in groups");
b = await bv();
const grp = b.groups.find((x) => x.name === g[1].grp);
const won = grp.table.find((t) => t.id === g[1].teamA.id);
ok(won.gw >= 3, "Bo5 forfeit counts 3-0 in the table", won);
const po = b.series.filter((x) => x.bracket === "W");
ok(po.filter((x) => x.round === 1).every((x) => x.bestOf === 5) && po.find((x) => x.round === 2).bestOf === 7, "groups playoff: semis Bo5, final Bo7");
reset();

// ===== 5. Groups default fixed 3 still works =====
await setup("Groups 3", { teamSize: 1, signupType: "solo" }, T("Rival").slice(0, 8));
v = await view();
await status("live", { formats: fm(v, "groups") });
b = await bv();
ok(b.series.filter((x) => x.bracket === "G").every((x) => x.bestOf === 3 && x.fixed), "default groups: fixed 3 games");
reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
