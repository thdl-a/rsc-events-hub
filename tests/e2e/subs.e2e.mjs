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
  const r = await put({ ...D, ...cfg });
  await status("signups_open");
  for (const p of players) await call(p.c, "POST", "/api/tournament/signup");
  await status("signups_closed"); await status("team_review");
  return r;
};
// Play every ready Swiss series: side a wins 3-1 unless `pick` says otherwise.
const playSwissRound = async (pick = () => "a") => { const b = await bv(); for (const x of b.series.filter((s) => s.bracket === "S" && s.status === "ready")) { const w = pick(x); await set(x.id, w === "a" ? 3 : 1, w === "a" ? 1 : 3); } };


sql("DELETE FROM results; DELETE FROM entry_members; DELETE FROM entries; DELETE FROM event_brackets; DELETE FROM events; DELETE FROM seasons WHERE number != 28; UPDATE seasons SET current = 1; UPDATE points_config SET first=100, second=70, top4=50, top8=35, played=20, series_win=5");
const get = (p) => call(A, "GET", p);
const pub = (p) => call("", "GET", p);
// Play every ready series in every bracket until nothing is ready. pick(series) → "a" | "b".
const win = (x, side) => {
  if (x.fixed) { const w = x.bestOf === 1 ? 1 : Math.ceil(x.bestOf / 2); const l = x.bestOf - w; return side === "a" ? [w, l] : [l, w]; }
  if (x.adv) return side === "a" ? [4, 1] : [1, 4];
  const w = Math.floor(x.bestOf / 2) + 1; return side === "a" ? [w, 0] : [0, w];
};
const playAll = async (pick = () => "a") => {
  for (let i = 0; i < 60; i++) {
    const v = await view(); const ready = v.brackets.flatMap((b) => b.bracket?.series ?? []).filter((x) => x.status === "ready");
    if (!ready.length) return v;
    for (const x of ready) { const [a, b] = win(x, pick(x)); const r = await set(x.id, a, b); if (!r.ok) console.log("set failed", x.roundName, a, b, r.error); }
  }
};
const finish = async (name, cfg, players, format) => {
  await setup(name, cfg, players);
  let v = await view();
  const r = await status("live", { formats: fm(v, format) });
  if (!r.ok) console.log("live failed", r.error);
  return playAll();
};

// ===== substitutions =====
const vets = T("Veteran").slice(0, 12), rivals = T("Rival");
const R1 = rivals[0], R2 = rivals[1], R3 = rivals[2];
const top3 = [...vets].sort((a, b) => b.mmr - a.mmr).slice(0, 3).reduce((s, p) => s + p.mmr, 0);
// An unlinked, very high MMR player from the sheet (not one of the test people) for the cap check.
const big = rows.filter((r) => !people.some((p) => p.rsc === r[0])).sort((a, b) => Number(b[5]) - Number(a[5]))[0];
const sub = (who, tid, outRsc, inRsc, extra = {}) => call(who, "POST", `/api/admin/teams/${tid}/sub`, { outRsc, inRsc, ...extra });
const teamOfP = (v, rsc) => v.teams.find((t) => t.members.some((m) => m.rscId === rsc));

await setup("Subs", { teamSize: 3, signupType: "solo", mmrCap: top3 }, vets);
let v = await view();
let r = await sub(A, v.teams[0].id, v.teams[0].members[0].rscId, R1.rsc);
ok(r.status === 400 && /live bracket/.test(r.error), "no subs before the bracket is live", r);
ok((await status("live", { formats: fm(v, "single") })).ok, "bracket live");
v = await view();
const [t0, t1, t2, t3] = v.teams;
r = await sub(A, t0.id, t0.members[0].rscId, "RSC999999999");
ok(r.status === 400 && /isn't in the RSC player records/.test(r.error), "unknown RSC ID refused", r);
r = await sub(A, t0.id, t1.members[0].rscId, R1.rsc);
ok(r.status === 400 && /isn't on this team/.test(r.error), "player to replace must be on the team", r);
r = await sub(A, t0.id, t0.members[0].rscId, t1.members[0].rscId);
ok(r.status === 400 && /already on/.test(r.error), "sub can't already be on another team", r);

// A committee member who plays on t0: can't touch t0's roster, can sub elsewhere.
const mp = people.find((p) => p.rsc === t0.members[0].rscId);
await call(A, "POST", "/api/admin/admins", { discordId: mp.d, role: "member" });
r = await sub(mp.c, t0.id, t0.members[1].rscId, R1.rsc);
ok(r.status === 403 && /on this team/.test(r.error), "member can't sub on their own team", r);
const t1out = t1.members[0];
r = await sub(mp.c, t1.id, t1out.rscId, R1.rsc);
ok(r.ok && r.in && r.out, "member subs a player on another team (before it has played)", r);
v = await view();
ok(teamOfP(v, R1.rsc)?.id === t1.id && !teamOfP(v, t1out.rscId), "roster: sub in, old player out");
ok(v.teams.find((t) => t.id === t1.id).subs?.length === 1, "team shows the sub", v.teams.find((t) => t.id === t1.id));
ok((await call(A, "GET", "/api/admin/audit")).entries.some((e) => e.action === "Substituted a player" && /→/.test(e.detail ?? "") && e.role === "member"), "audit: substitution logged");

// Play one semi; then sub on its winner (has played) → the old player keeps credit as "subbed out".
let semis = v.brackets[0].bracket.series.filter((x) => x.status === "ready");
const semiW = semis.find((x) => ![x.teamA.id, x.teamB.id].includes(t1.id)) ?? semis[0]; // keep t1's single sub separate from W's
await set(semiW.id, 3, 0);
v = await view();
const W = v.teams.find((t) => t.id === semiW.teamA.id);
const wOut = W.members.find((m) => m.rscId !== mp.rsc);
r = await sub(A, W.id, wOut.rscId, R2.rsc);
ok(r.ok, "head subs on a team that has played", r);
// The old player can't report any more; the sub can.
const wOutP = people.find((p) => p.rsc === wOut.rscId);
const capTeam = v.teams.find((t) => ![t1.id, W.id].includes(t.id) && !t.members.some((m) => m.rscId === mp.rsc)) ?? v.teams.find((t) => ![t1.id, W.id].includes(t.id));
r = await sub(A, capTeam.id, capTeam.members[0].rscId, wOut.rscId);
ok(r.status === 400 && /subbed out of/.test(r.error), "a subbed-out player can't join another team", r);

// MMR cap: a much stronger sub pushes the team over → warning first.
const low = [...capTeam.members].sort((a, b) => a.mmr - b.mmr)[0];
const after = capTeam.members.reduce((s, m) => s + m.mmr, 0) - low.mmr + Number(big[5]);
ok(after > top3, "precondition: the big sub breaks the cap", { after, top3 });
r = await sub(A, capTeam.id, low.rscId, big[0]);
ok(r.status === 409 && r.needsConfirm && /over cap/.test(r.error), "over-cap sub asks to confirm", r);
ok(!teamOfP(await view(), big[0]), "…nothing changed yet");
r = await sub(A, capTeam.id, low.rscId, big[0], { confirm: true });
ok(r.ok, "confirmed over-cap sub goes through (unlinked sub is fine)", r);

// Finish: W's final — the old player can't report, the sub can.
v = await view();
semis = v.brackets[0].bracket.series.filter((x) => x.status === "ready" && x.round === 1);
for (const x of semis) await set(x.id, 3, 0);
v = await view();
const fin = v.brackets[0].bracket.series.find((x) => x.status === "ready");
const finW = fin && [fin.teamA.id, fin.teamB.id].includes(W.id);
if (finW) {
  r = await call(wOutP.c, "POST", `/api/series/${fin.id}/report`, { us: 4, them: 0 });
  ok(r.status === 403, "subbed-out player can't report", r);
  r = await call(R2.c, "POST", `/api/series/${fin.id}/report`, { us: 4, them: 0 });
  ok(r.ok, "the sub can report for the team", r);
}
await playAll();
v = await view();
ok(v.status === "complete" && v.eventId, "event complete and archived");
const d = await pub(`/api/stats/archive/${v.eventId}`);
const entries = d.brackets[0].entries;
const eW = entries.find((e) => e.players.some((p) => p.rscId === R2.rsc));
const e1 = entries.find((e) => e.players.some((p) => p.rscId === R1.rsc));
ok(eW.players.length === 4 && eW.players.find((p) => p.rscId === R2.rsc).sub === "in" && eW.players.find((p) => p.rscId === wOut.rscId).sub === "out", "archive: sub in + played player kept as subbed out", eW.players);
ok(e1.players.length === 3 && !e1.players.some((p) => p.rscId === t1out.rscId) && e1.players.find((p) => p.rscId === R1.rsc).sub === "in", "archive: a no-show replaced before playing gets no credit", e1.players);
const pp = await pub(`/api/stats/players/${wOut.rscId}`);
ok(pp.history?.some((h) => h.eventId === v.eventId && h.sub === "out"), "player page: event listed as subbed out", pp.history?.[0]);
ok(!(await pub(`/api/stats/players/${t1out.rscId}`)).history?.some((h) => h.eventId === v.eventId), "no-show: event not in their history");

// Reopen → sub log cleared (rosters keep the subs), and no subs outside live.
ok((await status("team_review", { confirmName: "Subs" })).ok, "back to team review");
ok(sql("SELECT COUNT(*) n FROM team_subs")[0].n === 0, "sub log cleared on reset");
ok(teamOfP(await view(), R2.rsc), "rosters keep the sub");

// 1v1: no subs.
reset(); sql("DELETE FROM team_subs");
await setup("Solo subs", { teamSize: 1, signupType: "solo" }, vets.slice(0, 4));
v = await view(); await status("live", { formats: fm(v, "single") }); v = await view();
r = await sub(A, v.teams[0].id, v.teams[0].members[0].rscId, R3.rsc);
ok(r.status === 400 && /1v1/.test(r.error), "1v1: no subs", r);

reset(); sql("DELETE FROM team_subs; DELETE FROM admins WHERE discord_id != '998000000000000001'");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
