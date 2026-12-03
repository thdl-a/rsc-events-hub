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
const labels = (d, bi = 0) => d.brackets[bi].entries.map((e) => e.place);
const count = (arr) => arr.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});


const HEAD2 = "998000000000000002", MEMBER2 = "998000000000000003";
sql("DELETE FROM audit_log; DELETE FROM admins WHERE discord_id NOT LIKE '998000000000000001'");
const P4 = T("Rival").slice(0, 4);
const memberPlayer = P4[0];               // a committee member who is also playing
const M = mint(MEMBER2);                  // committee member (not playing)
const MP = memberPlayer.c;                // committee member who is playing

// ===== roles =====
let r = await call(A, "POST", "/api/admin/admins", { discordId: MEMBER2, label: "Member A", role: "member" });
ok(r.ok, "head adds a committee member");
ok((await call(A, "POST", "/api/admin/admins", { discordId: memberPlayer.d, label: "Member Player", role: "member" })).ok, "head adds a second member (who is also a player)");
let team = await call(M, "GET", "/api/admin/admins");
ok(team.admins.length === 3 && team.admins.find((a) => a.discordId === MEMBER2).role === "member" && team.admins[0].role === "admin", "members can see who has which role", team);
const me = await call(M, "GET", "/api/me");
ok(me.isAdmin && me.role === "member", "/api/me: role member", me);
ok((await call(A, "GET", "/api/me")).role === "admin", "/api/me: role admin");
ok((await call("", "GET", "/api/admin/admins")).status === 401, "signed out: 401");
ok((await call(people[5].c, "GET", "/api/admin/admins")).status === 403, "non-staff: 403");

// ===== member allowed =====
ok((await call(M, "GET", "/api/admin/settings")).tierOrder, "member: read settings");
ok((await call(M, "GET", "/api/admin/history")).events, "member: read history");
ok((await call(M, "POST", "/api/admin/refresh")).status !== 403, "member: refresh sheet");
ok((await call(M, "POST", "/api/admin/tournament", { name: "Committee Cup" })).ok, "member: create tournament");
ok((await call(M, "PUT", "/api/admin/tournament", { config: { ...D, teamSize: 1, signupType: "solo" } })).ok, "member: save settings");
ok((await call(M, "POST", "/api/admin/tournament/status", { status: "signups_open" })).ok, "member: change status");
// ===== member denied =====
const deny = async (who, method, p, body, msg) => { const x = await call(who, method, p, body); ok(x.status === 403, msg, x); };
await deny(M, "PUT", "/api/admin/settings", { tierOrder: ["A"] }, "member: can't change tier order");
await deny(M, "PUT", "/api/admin/settings", { sheetId: "x".repeat(30) }, "member: can't change the sheet");
await deny(M, "GET", "/api/admin/overrides", null, "member: can't read MMR overrides");
await deny(M, "PUT", "/api/admin/overrides", { rscId: "RSC000001", mmr: 1000 }, "member: can't set MMR overrides");
await deny(M, "GET", "/api/admin/links", null, "member: can't read links");
await deny(M, "POST", "/api/admin/links", { discordId: "123456789012345678", rscId: "RSC000001" }, "member: can't link accounts");
await deny(M, "DELETE", "/api/admin/links/123456789012345678", null, "member: can't unlink");
await deny(M, "POST", "/api/admin/admins", { discordId: "123456789012345678", role: "member" }, "member: can't add staff");
await deny(M, "POST", "/api/admin/admins", { discordId: MEMBER2, role: "head" }, "member: can't promote themselves");
await deny(M, "DELETE", `/api/admin/admins/${memberPlayer.d}`, null, "member: can't remove staff");
await deny(M, "POST", "/api/admin/seasons", { number: 40 }, "member: can't add seasons");
await deny(M, "PUT", "/api/admin/points", { first: 1, second: 1, top4: 1, top8: 1, played: 1, series_win: 1 }, "member: can't change points");
await deny(M, "GET", "/api/admin/audit", null, "member: can't read the audit log");
await deny(M, "DELETE", "/api/admin/tournament", null, "member: can't delete a draft/in-progress tournament");
await deny(M, "GET", "/api/admin/unknown-endpoint", null, "member: unknown admin endpoints are denied by default");
ok((await call(A, "GET", "/api/admin/overrides")).overrides && (await call(A, "GET", "/api/admin/links")).links, "head: can read overrides and links");

// ===== run an event as a member =====
for (const p of P4) await call(p.c, "POST", "/api/tournament/signup");
ok((await call(M, "POST", "/api/admin/tournament/status", { status: "signups_closed" })).ok, "member: open check-in");
ok((await call(M, "POST", "/api/admin/tournament/status", { status: "team_review" })).ok, "member: team review");
let v = await view();
{ const r = await call(M, "POST", "/api/admin/tournament/status", { status: "live", formats: fm(v, "single") });
  ok(!r.ok && /waiting approval/.test(r.error ?? ""), "member: can't start their own event's bracket before approval", r); }
ok((await call(A, "POST", "/api/admin/tournament/approve", { rev: (await call(A, "GET", "/api/tournament")).approval?.rev })).ok, "head: approves the member's event");
ok((await call(M, "POST", "/api/admin/tournament/status", { status: "live", formats: fm(v, "single") })).ok, "member: start bracket (once approved)");
let b = await bv();
v = await view();
const myTeam = v.teams.find((t) => t.members.some((m) => m.rscId === memberPlayer.rsc)).id;
const own = b.series.find((x) => x.status === "ready" && (x.teamA?.id === myTeam || x.teamB?.id === myTeam));
const other = b.series.find((x) => x.status === "ready" && x.teamA?.id !== myTeam && x.teamB?.id !== myTeam);
ok(own && other, "found the member-player's own series and another", { own: !!own, other: !!other });
const w = (x) => Math.floor(x.bestOf / 2) + 1;
r = await call(MP, "POST", `/api/admin/series/${own.id}`, { scoreA: w(own), scoreB: 0 });
ok(r.status === 403 && /playing in this series/.test(r.error), "member who is playing: can't score their own series", r);
r = await call(MP, "POST", `/api/admin/series/${other.id}`, { scoreA: w(other), scoreB: 0 });
ok(r.ok, "…but can score a different series", r);
r = await call(M, "POST", `/api/admin/series/${own.id}`, { scoreA: w(own), scoreB: 1 });
ok(r.ok, "another member can score that series", r);
r = await call(A, "POST", `/api/admin/series/${own.id}`, { clear: true });
ok(r.ok, "head can clear it");
r = await call(A, "POST", `/api/admin/series/${own.id}`, { scoreA: w(own), scoreB: 0 });
ok(r.ok, "head can score a series (even for a team a head plays in)");
ok((await call(M, "POST", `/api/admin/teams/${v.teams[0].id}/name`, { name: "By Member" })).ok, "member: rename a team");
// finish the event
await playAll();
v = await view();
ok(v.status === "complete", "event complete");
ok(v.eventId, "…and archived");
// archived events
r = await call(M, "PUT", `/api/admin/events/${v.eventId}`, { name: "Hacked" });
ok(r.status === 403, "member: can't edit archived event details", r);
r = await call(M, "PUT", `/api/admin/events/${v.eventId}`, { official: false });
ok(r.ok, "member: can mark an event unofficial");
ok((await call(M, "PUT", `/api/admin/events/${v.eventId}`, { official: true })).ok, "member: can mark it official again");
await deny(M, "DELETE", `/api/admin/events/${v.eventId}`, null, "member: can't delete an archived event");
await deny(M, "POST", "/api/admin/tournament/status", { status: "team_review" }, "member: can't reopen a finished tournament");
r = await call(A, "POST", "/api/admin/tournament/status", { status: "team_review" });
ok(r.status === 400, "head: reopening needs the typed name", r);
r = await call(A, "POST", "/api/admin/tournament/status", { status: "team_review", confirmName: "wrong" });
ok(r.status === 400, "head: wrong name refused", r);
ok((await view()).status === "complete" && (await pub("/api/stats/archive")).events.some((e) => e.id === v.eventId), "…nothing was deleted");
ok((await call(M, "DELETE", "/api/admin/tournament")).ok, "member: can clear a finished tournament");
ok((await pub("/api/stats/archive")).events.some((e) => e.id === v.eventId), "…history kept");

// ===== member can't delete a draft; head can =====
await call(M, "POST", "/api/admin/tournament", { name: "Draft" });
await deny(M, "DELETE", "/api/admin/tournament", null, "member: can't delete a draft");
// date order
{ const iso = (h) => new Date(Date.UTC(2031, 0, 15, h)).toISOString(); // 2031-01-15, 12:00-23:00 UTC = 7 AM-6 PM Eastern; use hours that stay in 12 PM-11:30 PM ET
  const et = (h) => new Date(Date.UTC(2031, 0, 15, h + 5)).toISOString(); // EST = UTC-5
  const put = (c) => call(A, "PUT", "/api/admin/tournament", { config: c });
  let x = await put({ signupClose: et(19), startTime: et(18) });
  ok(x.status === 400 && /Signups must close before the start time/.test(x.error), "signups can't close after the start", x);
  x = await put({ signupClose: et(7), startTime: et(10) });
  ok(x.status === 400 && /Start time must be between 12:00 PM and 11:30 PM/.test(x.error), "start time before noon ET refused", x);
  x = await put({ signupClose: et(7), startTime: et(19) });
  ok(x.ok, "signups can close at any time of day (7 AM)", x);
  x = await put({ signupClose: et(18), startTime: et(19), withdrawDeadline: et(18), checkinOpen: et(17), checkinClose: et(18) });
  const cfg = (await call(A, "GET", "/api/tournament")).config;
  ok(x.ok && !("withdrawDeadline" in cfg) && !("checkinOpen" in cfg) && !("checkinClose" in cfg), "old withdrawal / check-in fields are ignored and not stored", cfg); }
ok((await call(A, "DELETE", "/api/admin/tournament")).ok, "head: can delete a draft");

// ===== audit log =====
const log = await call(A, "GET", "/api/admin/audit");
const acts = log.entries.map((e) => e.action);
ok(["Entered a result", "Cleared a result", "Created a tournament", "Changed tournament status", "Renamed a team", "Cleared the tournament", "Made an event unofficial", "Added or changed staff"].every((a) => acts.includes(a)), "audit log: covers results, clears, status, renames, staff changes", [...new Set(acts)]);
const res = log.entries.find((e) => e.action === "Entered a result" && e.role === "member");
ok(res && res.name && /vs/.test(res.detail) && /\d-\d/.test(res.detail), "audit entry: who, role, teams and score", res);
ok(log.entries.every((e) => e.at && e.discordId), "every entry has time and actor");
const n0 = log.entries.length;
await deny(M, "POST", "/api/admin/seasons", { number: 41 }, "denied action");
ok((await call(A, "GET", "/api/admin/audit")).entries.length === n0, "denied actions aren't logged");
// clearing the log: Admins only, leaves one entry saying who cleared it
await deny(M, "DELETE", "/api/admin/audit", null, "member: can't clear the audit log");
ok((await call(A, "GET", "/api/admin/audit")).entries.length === n0, "...and the log is untouched");
r = await call(A, "DELETE", "/api/admin/audit");
ok(r.ok && r.cleared === n0, "admin clears the audit log", r);
{ const e = (await call(A, "GET", "/api/admin/audit")).entries;
  ok(e.length === 1 && e[0].action === "Cleared the audit log" && e[0].role === "admin" && e[0].detail === `${n0} entries deleted`, "one entry left: who cleared it and how many", e); }

// ===== staff management rules =====
ok((await call(A, "POST", "/api/admin/admins", { discordId: MEMBER2, role: "head" })).ok, "head promotes a member");
ok((await call(A, "GET", "/api/admin/admins")).admins.find((a) => a.discordId === MEMBER2).role === "head" && (await call(M, "GET", "/api/admin/overrides")).overrides, "…who then has head access");
ok((await call(A, "POST", "/api/admin/admins", { discordId: MEMBER2, role: "member" })).ok, "head demotes them again");
r = await call(A, "POST", "/api/admin/admins", { discordId: "998000000000000001", role: "member" });
ok(r.status === 400, "can't change your own role", r);
sql("UPDATE admins SET protected = 1 WHERE discord_id = '" + MEMBER2 + "'");
await call(A, "POST", "/api/admin/admins", { discordId: HEAD2, role: "head" });
r = await call(A, "POST", "/api/admin/admins", { discordId: HEAD2, role: "member" });
ok(r.ok, "with two heads, one can be demoted");
sql("UPDATE admins SET role = 'head', protected = 1 WHERE discord_id = '" + MEMBER2 + "'");
r = await call(A, "POST", "/api/admin/admins", { discordId: MEMBER2, role: "member" });
ok(r.status === 400, "a protected head can't be demoted", r);
r = await call(A, "DELETE", `/api/admin/admins/${MEMBER2}`);
ok(r.status === 400, "a protected admin can't be removed", r);
sql("UPDATE admins SET protected = 0, role = 'member' WHERE discord_id = '" + MEMBER2 + "'");
ok((await call(A, "DELETE", `/api/admin/admins/${memberPlayer.d}`)).ok && (await call(A, "DELETE", `/api/admin/admins/${MEMBER2}`)).ok && (await call(A, "DELETE", `/api/admin/admins/${HEAD2}`)).ok, "head removes members");
r = await call(A, "DELETE", "/api/admin/admins/998000000000000001");
ok(r.status === 400, "a protected Admin can't be removed (not even by themselves)", r);
ok((await call(M, "GET", "/api/admin/admins")).status === 403, "removed member loses access");
reset(); sql("DELETE FROM admins WHERE discord_id != '998000000000000001'");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
