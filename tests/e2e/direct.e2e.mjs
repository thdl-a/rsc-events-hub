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
const want = { Veteran: 12 };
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


// Players who have never signed in (not linked): Veteran rows not used above.
const used = new Set(people.map((p) => p.rsc));
const ghosts = rows.filter((r) => r[9] === "Veteran" && !used.has(r[0])).slice(0, 8).map((r) => r[0]);
const V = T("Veteran");
const [cap, cap2, cap3, solo, mate, extra] = V;
const search = (who, q) => call(who.c, "GET", `/api/players/search?q=${encodeURIComponent(q)}`);
const me = async (who) => (await view(who.c)).me;
const teamOf = (v, rsc) => v.teams.find((t) => t.members.some((m) => m.rscId === rsc));

// ===== 1. direct add (default), mixed event =====
await call(A, "POST", "/api/admin/tournament", { name: "Direct" });
let r = await put({ ...D, teamSize: 3, signupType: "mixed" });
let v = await view();
ok(r.ok && v.config.teamJoin === "direct", "default: captain adds teammates directly", v.config.teamJoin);
await status("signups_open");
r = await search(cap, ghosts[0]);
ok(r.direct === true && r.players.length === 1 && r.players[0].rscId === ghosts[0] && r.players[0].tier === "Veteran" && r.players[0].signedUp === false, "search finds a player who never signed in, with tier", r);
r = await call(cap.c, "POST", "/api/tournament/team", { name: "Ghost Squad", members: [ghosts[0], ghosts[1]] });
ok(r.ok && r.direct, "captain creates a team with two players who never signed in", r);
v = await view();
let tm = teamOf(v, ghosts[0]);
ok(tm && tm.members.length === 3 && tm.members.every((m) => !m.pending), "teammates are on the team straight away (no pending invites)");
ok(tm.members.filter((m) => m.addedBy === tm.members[0].name).length === 2 && !tm.members[0].addedBy, "admin sees 'added by' the captain");
ok(tm.notes?.some((n) => /Hasn't signed in yet/.test(n)), "admin note: hasn't signed in yet", tm.notes);
r = await search(cap2, ghosts[0]);
ok(r.players[0]?.signedUp === true, "search marks players already on a team");
r = await call(cap2.c, "POST", "/api/tournament/team", { name: "", members: [ghosts[0], ghosts[2]] });
ok(r.status === 409 && /already signed up/.test(r.error), "can't add a player who's already on a team", r);
await call(solo.c, "POST", "/api/tournament/signup");
r = await call(cap2.c, "POST", "/api/tournament/team", { name: "", members: [solo.rsc, ghosts[2]] });
ok(r.status === 409 && /already signed up/.test(r.error), "can't pull a player out of the solo pool", r);
r = await put({ teamJoin: "invite" });
ok(r.status === 400 && /how teammates join/.test(r.error), "setting locked once players sign up", r);

// Linked player added by someone else: sees who added them, can leave (not withdraw).
r = await call(cap3.c, "POST", "/api/tournament/team", { name: "Third", members: [mate.rsc, ghosts[3]] });
ok(r.ok, "captain adds a linked player and a ghost");
let m = await me(mate);
ok(m.signedUp && m.addedBy && m.canLeave && !m.canWithdraw, "added player sees 'added by', can leave, can't withdraw the team", m);
r = await call(mate.c, "DELETE", "/api/tournament/signup");
ok(r.status === 400 && /Leave team/.test(r.error), "added player can't withdraw the whole team", r);
ok((await me(cap3)).canWithdraw && !(await me(cap3)).canLeave, "captain can withdraw, not leave");
r = await call(cap3.c, "POST", "/api/tournament/team/leave");
ok(r.status === 400, "captain can't 'leave' (they withdraw)", r);
ok((await call(mate.c, "POST", "/api/tournament/team/leave")).ok, "added player leaves");
v = await view();
m = await me(mate);
ok(!m.signedUp && teamOf(v, cap3.rsc).members.length === 2, "they're out of the tournament; team is down to 2");
r = await call(cap3.c, "POST", "/api/tournament/team/invite", { rscId: mate.rsc });
ok(r.status === 403 && /left your team/.test(r.error), "captain can't add them back", r);
ok((await call(cap3.c, "POST", "/api/tournament/team/invite", { rscId: ghosts[4] })).ok, "captain adds someone else instead");
v = await view();
ok(teamOf(v, cap3.rsc).members.length === 3 && teamOf(v, ghosts[4])?.id === teamOf(v, cap3.rsc).id, "team full again");
ok((await call(mate.c, "POST", "/api/tournament/signup")).ok, "the player who left can still sign up solo");

// Captain withdraws: the whole team (including added players) is gone.
await call(cap2.c, "POST", "/api/tournament/team", { name: "Gone", members: [ghosts[5], ghosts[6]] });
ok((await call(cap2.c, "DELETE", "/api/tournament/signup")).ok, "captain withdraws team");
v = await view();
ok(!teamOf(v, ghosts[5]) && !(await search(cap, ghosts[5])).players[0]?.signedUp, "added players freed up");
// Admin removes a ghost before review.
ok((await call(A, "DELETE", `/api/admin/tournament/signups/${ghosts[1]}`)).ok && teamOf(await view(), cap.rsc).members.length === 2, "admin can remove an added player");
ok((await call(cap.c, "POST", "/api/tournament/team/invite", { rscId: ghosts[1] })).ok, "captain can re-add a player an admin removed");

// ===== no check-in: signed up means ready; withdrawing stays open until the bracket starts =====
await status("signups_closed");
m = await me(cap);
ok(!("canCheckin" in m) && m.canWithdraw && m.withdrawsTeam, "signups closed: no check-in, captain can still withdraw the team", m);

await status("team_review");
v = await view();
const t1 = teamOf(v, cap.rsc), t3 = teamOf(v, cap3.rsc);
ok(!t1.issues.length && t1.notes.some((n) => /signed in/.test(n)), "ghost team: no issues, just the 'hasn't signed in' note", t1);
ok(!t3.issues.length, "every full team is ready without check-in", t3.issues);
ok((await me(cap3)).canWithdraw, "team review: withdraw still offered");
r = await call(cap3.c, "DELETE", "/api/tournament/signup");
v = await view();
ok(r.ok && !teamOf(v, cap3.rsc) && !teamOf(v, ghosts[4]), "team review: captain withdraws the whole team", r);
r = await call(mate.c, "POST", "/api/tournament/team/leave");
ok(r.status === 400, "leave needs a team (mate is solo now)", r);
reset();

// ===== 2. invite mode still works =====
await call(A, "POST", "/api/admin/tournament", { name: "Invites" });
await put({ ...D, teamSize: 3, signupType: "team", teamJoin: "invite" });
v = await view();
ok(v.config.teamJoin === "invite", "invite mode saved");
await status("signups_open");
r = await search(cap, ghosts[0]);
ok(r.direct === false && r.players.length === 0, "invite mode: search only finds players who signed in", r);
r = await call(cap.c, "POST", "/api/tournament/team", { name: "", members: [ghosts[0], mate.rsc] });
ok(r.status === 400 && /linked/.test(r.error), "invite mode: unlinked players can't be picked", r);
r = await call(cap.c, "POST", "/api/tournament/team", { name: "", members: [mate.rsc, extra.rsc] });
v = await view();
ok(r.ok && !r.direct && teamOf(v, cap.rsc).members.filter((x) => x.pending).length === 2, "invite mode: teammates pending");
for (const p of [mate, extra]) await call(p.c, "POST", `/api/tournament/invites/${r.teamId}/accept`);
m = await me(mate);
ok(m.signedUp && !m.addedBy && !m.canLeave && m.canWithdraw, "invite mode: accepted players withdraw as before, no leave");
// a pending invite at close: dropped, the team shows as short in review
r = await call(cap2.c, "POST", "/api/tournament/team", { name: "", members: [V[6].rsc, V[7].rsc] });
const pend = r.teamId;
ok(r.ok && pend, "invite mode: second team created with two pending invites", r);
await call(V[6].c, "POST", `/api/tournament/invites/${pend}/accept`);
await status("signups_closed");
v = await view();
ok(!v.teams.some((t) => t.members.some((x) => x.pending)), "invite mode: invites nobody accepted are dropped when signups close", v.teams.map((t) => t.members));
await status("team_review");
v = await view();
const pt = v.teams.find((t) => t.id === pend);
ok(pt && pt.members.length === 2 && pt.issues.some((x) => /Needs 3/.test(x)) && !pt.issues.some((x) => /invite/i.test(x)), "invite mode: that team is flagged short in review (2 of 3)", pt);
ok(!teamOf(v, cap.rsc).issues.length, "invite mode: accepted team ready without check-in", teamOf(v, cap.rsc).issues);
reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
