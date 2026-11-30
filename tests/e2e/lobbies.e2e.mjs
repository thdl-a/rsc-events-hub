// Batch C: each series gets a lobby (room RSC### from RSC100, a 4-digit passcode) once both teams are known.
// Only staff and the two teams in that series ever receive it, through any API. A redone series keeps its lobby.
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, (e) => { console.log("FAIL crashed: " + String(e?.stack ?? e).split("\n").slice(0, 4).join(" | ")); process.exit(1); });
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
// (the HTTP status wins over a "status" field in the body)
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { /* */ } return { ...j, status: r.status, text }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const A = mint("998000000000000001");
const asPlayer = (rsc) => mint("997000000000000" + rsc.slice(4));
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM lobbies; DELETE FROM tournament; DELETE FROM links WHERE discord_id LIKE '997%'");
const ET = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
let start = Date.now() + 26 * 3600e3; while (ET(start) < 12 || ET(start) > 22) start += 3600e3;
const D = { startTime: new Date(start).toISOString(), signupClose: new Date(start - 30 * 60e3).toISOString() };
const status = (s, extra = {}) => call(A, "POST", "/api/admin/tournament/status", { status: s, ...extra });
const staff = () => call(A, "GET", "/api/tournament");
// Every {room, pass} anywhere in a response, and every RSC### room name anywhere in its raw text.
const found = (o, out = []) => { if (o && typeof o === "object") { if (typeof o.room === "string" && "pass" in o) out.push(`${o.room}/${o.pass}`); for (const v of Object.values(o)) found(v, out); } return out; };
const rooms = (text) => [...new Set(text.match(/RSC\d{3,}(?![\d])/g) ?? [])].filter((r) => !/^RSC\d{4,}$/.test(r) || false);
const setup = async (name, count, format) => {
  reset();
  await call(A, "POST", "/api/admin/tournament", { name, test: true });
  await call(A, "PUT", "/api/admin/tournament", { config: { ...D, teamSize: 3, signupType: "solo" } });
  await status("signups_open");
  await call(A, "POST", "/api/admin/test/players", { count });
  await status("signups_closed"); await status("team_review");
  const pre = await staff();
  ok(sql("SELECT COUNT(*) n FROM lobbies")[0].n === 0 && found(pre).length === 0, `${name}: no lobbies before the bracket starts`);
  const r = await status("live", { formats: Object.fromEntries(pre.brackets.map((b) => [b.id, format])) });
  ok(r.ok, `${name}: live (${format})`, r);
  sql(`UPDATE tournament SET config = json_set(config, '$.test', json('false'))`); // let the test players see it
  return staff();
};
const memberCk = (v, teamId) => asPlayer(v.teams.find((t) => t.id === teamId).members[0].rscId);
const seriesOf = (v) => v.brackets.flatMap((b) => b.bracket?.series ?? []);

// ===== single elimination, 4 teams =====
let v = await setup("Lobby cup", 12, "single");
let all = seriesOf(v);
const semis = all.filter((x) => x.status === "ready");
ok(semis.length === 2, "two semi-finals are ready", semis.length);
ok(semis.every((x) => x.lobby && /^RSC[1-9]\d\d$/.test(x.lobby.room) && /^[1-9]\d{3}$/.test(x.lobby.pass)), "staff: each ready series has a lobby RSC### (no leading zero) and a 4-digit passcode", semis.map((x) => x.lobby));
ok(semis.map((x) => x.lobby.room).sort().join() === "RSC100,RSC101", "rooms start at RSC100 and count up", semis.map((x) => x.lobby.room));
const final = all.find((x) => x.status !== "ready" && x.status !== "bye" && !(x.teamA && x.teamB));
ok(final && final.lobby === null, "a series still waiting for its teams has no lobby yet", final);
const [s1, s2] = semis;
const p1a = memberCk(v, s1.teamA.id), p1b = memberCk(v, s1.teamB.id), p2a = memberCk(v, s2.teamA.id);

// the two teams in semi 1
let r1 = await call(p1a, "GET", "/api/tournament");
ok(r1.me?.series?.seriesId === s1.id && r1.me.series.lobby?.room === s1.lobby.room && r1.me.series.lobby.pass === s1.lobby.pass, "a player in the series gets its lobby on their series card", r1.me?.series);
ok(r1.me.lobbies?.length === 1 && r1.me.lobbies[0].seriesId === s1.id && r1.me.lobbies[0].room === s1.lobby.room, "…and in their list of open lobbies", r1.me.lobbies);
ok([...new Set(found(r1))].join() === `${s1.lobby.room}/${s1.lobby.pass}`, "…and no other lobby anywhere in the response", found(r1));
ok(!r1.text.includes(s2.lobby.room) && !r1.text.includes(`"${s2.lobby.pass}"`), "…not even the other semi's room name or passcode as text");
ok(seriesOf(r1).every((x) => !("lobby" in x)), "the bracket every player sees carries no lobby field at all");
ok(seriesOf(r1).every((x) => !("myLobbies" in x)) && r1.brackets.every((b) => !b.bracket || !("myLobbies" in b.bracket)), "…and no per-player lobby list inside the bracket");
ok(r1.brackets.every((b) => !b.bracket?.mine || !("lobby" in b.bracket.mine)) && r1.brackets.some((b) => b.bracket?.mine), "the bracket's own 'my series' part carries no lobby either: it is only in the player's `me`", r1.brackets.map((b) => b.bracket?.mine));
const r1b = await call(p1b, "GET", "/api/tournament");
ok(r1b.me?.series?.lobby?.room === s1.lobby.room && r1b.me.series.lobby.pass === s1.lobby.pass, "the other team in the series sees the same lobby", r1b.me?.series?.lobby);
// a player in the other semi
const r2 = await call(p2a, "GET", "/api/tournament");
ok(r2.me?.series?.lobby?.room === s2.lobby.room && !r2.text.includes(s1.lobby.room) && !r2.text.includes(`"${s1.lobby.pass}"`), "a player in another series sees only their own lobby", found(r2));
// outsiders
const outsider = await call(mint("996000000000000777"), "GET", "/api/tournament");
ok(outsider.status === 200 && found(outsider).length === 0 && rooms(outsider.text).length === 0, "a signed-in player not in the event: no lobby anywhere", found(outsider));
const anon = await call("", "GET", "/api/tournament");
ok(found(anon).length === 0 && rooms(anon.text).length === 0, "signed out: no lobby anywhere");
for (const p of ["/api/stats/archive", "/api/stats/seasons", "/api/home", "/api/upcoming", "/api/me"]) {
  const x = await call(p1a, "GET", p);
  ok(found(x).length === 0 && rooms(x.text).length === 0, `${p}: no lobby`, x.status);
}
// ===== who triggers lobby creation =====
const lobbyCount = () => sql("SELECT COUNT(*) n FROM lobbies")[0].n;
sql("DELETE FROM lobbies");
await call("", "GET", "/api/tournament");
await call(mint("996000000000000777"), "GET", "/api/tournament");
ok(lobbyCount() === 0, "signed-out and teamless page loads never create lobbies", lobbyCount());
await call(p2a, "GET", "/api/tournament");
ok(lobbyCount() === 2, "a player on a team does (both open series get theirs)", lobbyCount());
// put the original lobbies back so the checks below can compare
sql(`DELETE FROM lobbies; INSERT INTO lobbies (series_id, team_lo, team_hi, room, pass) VALUES
  (${s1.id}, ${Math.min(s1.teamA.id, s1.teamB.id)}, ${Math.max(s1.teamA.id, s1.teamB.id)}, ${s1.lobby.room.slice(3)}, '${s1.lobby.pass}'),
  (${s2.id}, ${Math.min(s2.teamA.id, s2.teamB.id)}, ${Math.max(s2.teamA.id, s2.teamB.id)}, ${s2.lobby.room.slice(3)}, '${s2.lobby.pass}')`);

// ===== a lobby failure never breaks the page =====
sql("ALTER TABLE lobbies RENAME TO lobbies_gone"); // as if the worker were deployed before migration 0022
for (const [who, label] of [[A, "staff"], [p1a, "a player in a series"], ["", "signed out"]]) {
  const x = await call(who, "GET", "/api/tournament");
  const ss = seriesOf(x);
  ok(x.status === 200 && ss.length === seriesOf(v).length && ss.filter((y) => y.status === "ready").length === 2, `lobbies table missing: ${label} still gets the full bracket`, [x.status, ss.length, x.error]);
  ok(found(x).length === 0, `…with no lobby (${label})`, found(x));
}
const p1Fail = await call(p1a, "GET", "/api/tournament");
ok(p1Fail.me?.series?.seriesId === s1.id && p1Fail.me.series.lobby === null && (p1Fail.me.lobbies ?? []).length === 0, "…and the player's series card still works, just without the lobby", p1Fail.me?.series);
const rep1 = await call(p1a, "POST", `/api/series/${s1.id}/report`, { us: Math.floor(s1.bestOf / 2) + 1, them: 0 });
ok(rep1.ok, "…and results can still be reported", rep1);
sql(`ALTER TABLE lobbies_gone RENAME TO lobbies; DELETE FROM reports WHERE series_id = ${s1.id}`);
const back = await call(p1a, "GET", "/api/tournament");
ok(back.me?.series?.lobby?.room === s1.lobby.room, "once the table is back the lobby shows again, unchanged", back.me?.series?.lobby);

// a staff member sees every lobby
ok(new Set(found(v)).size === 2 && seriesOf(v).filter((x) => x.lobby).length === 2, "staff see every lobby (and only real ones)", found(v));

// ===== redo: the same two teams keep the same lobby =====
const need = (x) => Math.floor(x.bestOf / 2) + 1;
await call(A, "POST", `/api/admin/series/${s1.id}`, { scoreA: need(s1), scoreB: 0 });
await call(A, "POST", `/api/admin/series/${s1.id}`, { clear: true, confirm: true });
v = await staff();
let s1n = seriesOf(v).find((x) => x.id === s1.id);
ok(s1n.status === "ready" && s1n.lobby.room === s1.lobby.room && s1n.lobby.pass === s1.lobby.pass, "a cleared and replayed series keeps its lobby", [s1n.status, s1n.lobby, s1.lobby]);
// a finished series stays visible to staff (and drops off the players' open list)
await call(A, "POST", `/api/admin/series/${s1.id}`, { scoreA: need(s1), scoreB: 0 });
r1 = await call(p1a, "GET", "/api/tournament");
ok(!(r1.me.lobbies ?? []).some((l) => l.seriesId === s1.id), "once a series is finished it leaves the players' open lobbies");
// the final: appears when both semis are done
let mid = await staff();
ok(seriesOf(mid).find((x) => x.id === final.id).lobby === null, "the final has no lobby while one semi is still open");
await call(A, "POST", `/api/admin/series/${s2.id}`, { scoreA: need(s2), scoreB: 0 });
v = await staff();
const f1 = seriesOf(v).find((x) => x.id === final.id);
ok(f1.status === "ready" && f1.lobby?.room === "RSC102", "the final gets the next room as soon as both teams are known", f1.lobby);
// change semi 2's winner: a different final pairing gets a new lobby…
await call(A, "POST", `/api/admin/series/${s2.id}`, { scoreA: 0, scoreB: need(s2), confirm: true });
v = await staff();
const f2 = seriesOf(v).find((x) => x.id === final.id);
ok(f2.lobby && f2.lobby.room !== f1.lobby.room, "a different pairing in the same series gets a new lobby", [f1.lobby, f2.lobby]);
// …and the losing team's players no longer see the final's lobby
const loser = memberCk(v, s2.teamA.id);
const rl = await call(loser, "GET", "/api/tournament");
ok(!rl.text.includes(f2.lobby.room) && !rl.text.includes(f1.lobby.room), "a team knocked out of the final no longer sees its lobby", found(rl));
// change it back: the original pairing gets its original lobby back
await call(A, "POST", `/api/admin/series/${s2.id}`, { scoreA: need(s2), scoreB: 0, confirm: true });
v = await staff();
const f3 = seriesOf(v).find((x) => x.id === final.id);
ok(f3.lobby?.room === f1.lobby.room && f3.lobby.pass === f1.lobby.pass, "switching back to the original pairing restores the original lobby", [f1.lobby, f3.lobby]);
ok(new Set(sql("SELECT room FROM lobbies").map((x) => x.room)).size === sql("SELECT COUNT(*) n FROM lobbies")[0].n, "no room number is ever handed out twice");

// ===== no lobby for a finished series that never had one =====
// (s1 and s2 are finished here and the final is ready.) Drop the semis' lobbies: a read must not give finished series new ones.
sql(`DELETE FROM lobbies WHERE series_id IN (${s1.id}, ${s2.id})`);
await call(A, "GET", "/api/tournament");
ok(sql(`SELECT COUNT(*) n FROM lobbies WHERE series_id IN (${s1.id}, ${s2.id})`)[0].n === 0, "finished series are not given lobbies (rooms stay gap-free for the series still to play)");
// put them back as they were (rooms RSC100/101), so numbering below is unaffected
sql(`INSERT INTO lobbies (series_id, team_lo, team_hi, room, pass) VALUES
  (${s1.id}, ${Math.min(s1.teamA.id, s1.teamB.id)}, ${Math.max(s1.teamA.id, s1.teamB.id)}, ${s1.lobby.room.slice(3)}, '${s1.lobby.pass}'),
  (${s2.id}, ${Math.min(s2.teamA.id, s2.teamB.id)}, ${Math.max(s2.teamA.id, s2.teamB.id)}, ${s2.lobby.room.slice(3)}, '${s2.lobby.pass}')`);

// ===== a removed team =====
const fNow = seriesOf(await staff()).find((x) => x.id === final.id);
const gone = fNow.teamB.id, stay = fNow.teamA.id;
sql(`UPDATE teams SET removed_at = datetime('now') WHERE id = ${gone}`);
const stayer = await call(memberCk(v, stay), "GET", "/api/tournament");
ok(stayer.me?.series?.seriesId === final.id ? stayer.me.series.lobby === null : true, "a series against a removed team shows the remaining team no lobby", stayer.me?.series);
ok(!(stayer.me?.lobbies ?? []).some((l) => l.seriesId === final.id) && !stayer.text.includes(fNow.lobby.room), "…and it is not in their open lobbies", stayer.me?.lobbies);
sql(`DELETE FROM lobbies WHERE series_id = ${final.id}`);
await call(A, "GET", "/api/tournament");
ok(sql(`SELECT COUNT(*) n FROM lobbies WHERE series_id = ${final.id}`)[0].n === 0, "…and no new lobby is made for it");
sql(`UPDATE teams SET removed_at = NULL WHERE id = ${gone}`);

// ===== many readers at once right after a matchup is decided =====
await call(A, "POST", `/api/admin/series/${final.id}`, { clear: true, confirm: true });
await call(A, "POST", `/api/admin/series/${s2.id}`, { clear: true, confirm: true });
sql(`DELETE FROM lobbies WHERE series_id = ${final.id}`);
await call(A, "POST", `/api/admin/series/${s2.id}`, { scoreA: need(s2), scoreB: 0 });
await Promise.all(Array.from({ length: 12 }, (_, i) => call(i % 2 ? p1a : A, "GET", "/api/tournament")));
const fl = sql(`SELECT room, pass FROM lobbies WHERE series_id = ${final.id}`);
ok(fl.length === 1, "12 simultaneous page loads create exactly one lobby for the final", fl);
ok(new Set(sql("SELECT room FROM lobbies").map((x) => x.room)).size === sql("SELECT COUNT(*) n FROM lobbies")[0].n, "…and rooms stay unique");

// ===== Start event (from an upcoming event) =====
const etH = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
const at = (days, hour) => { let m = Math.floor((Date.now() + days * 864e5) / 1800e3) * 1800e3; while (etH(m) !== 0 || new Date(m).getUTCMinutes() !== 0) m -= 1800e3; return new Date(m + hour * 3600e3).toISOString(); };
const up = await call(A, "POST", "/api/admin/upcoming", { title: "Lobby Start", summary: "x", details: "", startsAt: at(3, 20), signupsOpenAt: null, signupCloseAt: at(3, 19) });
ok(up.ok && up.id, "an upcoming event to start", up);
const before = lobbyCount();
const st1 = await call(A, "POST", `/api/admin/upcoming/${up.id}/start`);
ok(st1.status === 409 && lobbyCount() === before && before > 0, "Start while an event is running is refused and leaves its lobbies alone", [st1.status, before, lobbyCount()]);

// ===== back to team review, then live again: no old lobby survives =====
const oldRows = sql("SELECT series_id, room, pass FROM lobbies");
ok(oldRows.length > 0, "(the event has lobbies before the reset)", oldRows.length);
sql(`UPDATE tournament SET config = json_set(config, '$.test', json('true'))`); // a test event: no name to type
const back2 = await status("team_review");
ok(back2.ok && lobbyCount() === 0, "going back to team review deletes every lobby", [back2, lobbyCount()]);
sql("INSERT INTO lobbies (series_id, team_lo, team_hi, room, pass) VALUES (999999, 1, 2, 777, '1234')"); // something left behind by another path
const pre2 = await staff();
const relive = await status("live", { formats: Object.fromEntries(pre2.brackets.map((b) => [b.id, "single"])) });
ok(relive.ok && lobbyCount() === 0, "going live deletes any lobby still in the table", [relive, lobbyCount()]);
const v2 = await staff();
const rooms2 = seriesOf(v2).filter((x) => x.lobby).map((x) => x.lobby.room).sort();
ok(rooms2.join() === "RSC100,RSC101", "after a reset, rooms start again at RSC100", rooms2);
const oldKeys = new Set(oldRows.map((r) => `${r.series_id}/${r.room}/${r.pass}`));
ok(sql("SELECT series_id, room, pass FROM lobbies").every((r) => !oldKeys.has(`${r.series_id}/${r.room}/${r.pass}`)), "no old lobby row (same series, room and password) comes back");
sql(`UPDATE tournament SET config = json_set(config, '$.test', json('false'))`);

// ===== a new event starts again at RSC100 =====
sql(`UPDATE tournament SET config = json_set(config, '$.test', json('true'))`); // back to a test event, which can be cleared from any stage
const del = await call(A, "DELETE", "/api/admin/tournament");
ok(del.ok, "the event is cleared", del);
ok(sql("SELECT COUNT(*) n FROM lobbies")[0].n === 0, "clearing the event removes its lobbies");
sql("INSERT INTO lobbies (series_id, team_lo, team_hi, room, pass) VALUES (999999, 1, 2, 555, '1234')"); // a leftover from some older path
await call(A, "POST", "/api/admin/tournament", { name: "Next", test: true });
ok(sql("SELECT COUNT(*) n FROM lobbies")[0].n === 0, "creating a new event clears any leftover lobbies");
await call(A, "DELETE", "/api/admin/tournament");
sql("INSERT INTO lobbies (series_id, team_lo, team_hi, room, pass) VALUES (999999, 1, 2, 555, '1234')");
const st2 = await call(A, "POST", `/api/admin/upcoming/${up.id}/start`);
ok(st2.ok && lobbyCount() === 0, "starting an upcoming event also clears leftover lobbies", [st2, lobbyCount()]);
await call(A, "DELETE", "/api/admin/tournament");
sql(`DELETE FROM upcoming_events WHERE id = ${up.id}`);

// ===== the lobbies table missing (worker deployed before migration 0022) never breaks staff actions =====
await call(A, "DELETE", "/api/admin/tournament");
sql("ALTER TABLE lobbies RENAME TO lobbies_gone");
let nt = await call(A, "POST", "/api/admin/tournament", { name: "No table", test: true });
ok(nt.ok, "no lobbies table: creating an event works", nt);
await call(A, "PUT", "/api/admin/tournament", { config: { ...D, teamSize: 3, signupType: "solo" } });
await status("signups_open");
await call(A, "POST", "/api/admin/test/players", { count: 12 });
await status("signups_closed"); await status("team_review");
const pre3 = await staff();
nt = await status("live", { formats: Object.fromEntries(pre3.brackets.map((b) => [b.id, "single"])) });
ok(nt.ok, "…going live works", nt);
const g3 = await staff();
ok(g3.status === 200 && seriesOf(g3).some((x) => x.status === "ready") && found(g3).length === 0, "…the bracket loads, without lobbies", g3.status);
nt = await status("team_review");
ok(nt.ok, "…going back to team review works", nt);
nt = await call(A, "DELETE", "/api/admin/tournament");
ok(nt.ok, "…clearing the event works", nt);
const up3 = await call(A, "POST", "/api/admin/upcoming", { title: "No table start", summary: "x", details: "", startsAt: at(4, 20), signupsOpenAt: null, signupCloseAt: at(4, 19) });
nt = await call(A, "POST", `/api/admin/upcoming/${up3.id}/start`);
ok(nt.ok, "…starting an upcoming event works", nt);
nt = await call(A, "POST", `/api/admin/upcoming/${up3.id}/start`);
ok(nt.status === 400 || nt.status === 409, "…and starting it again is still refused", nt.status);
await call(A, "DELETE", "/api/admin/tournament");
sql(`DELETE FROM upcoming_events WHERE id = ${up3.id}`);
sql("ALTER TABLE lobbies_gone RENAME TO lobbies");

// ===== groups: a team with several open series sees each lobby =====
v = await setup("Lobby groups", 24, "groups");
all = seriesOf(v);
const ready = all.filter((x) => x.status === "ready");
ok(ready.length >= 4 && ready.every((x) => x.lobby), "groups: every ready series has a lobby", ready.length);
const roomsNow = all.filter((x) => x.lobby).map((x) => Number(x.lobby.room.slice(3))).sort((a, b) => a - b);
ok(roomsNow[0] === 100 && roomsNow.every((n, i) => n === 100 + i), "a new event's rooms start again at RSC100, with no gaps", roomsNow);
// many lobbies at once, many readers at once: each series exactly one lobby, rooms unique and gap-free
sql("DELETE FROM lobbies");
const someone = memberCk(v, ready[0].teamA.id);
await Promise.all(Array.from({ length: 10 }, (_, i) => call(i % 2 ? someone : A, "GET", "/api/tournament")));
const lr = sql("SELECT series_id, room, pass FROM lobbies ORDER BY room");
ok(lr.length === ready.length && new Set(lr.map((x) => x.series_id)).size === lr.length, "10 simultaneous first loads: exactly one lobby per open series", [lr.length, ready.length]);
ok(lr.every((x, i) => x.room === 100 + i) && lr.every((x) => /^[1-9]\d{3}$/.test(x.pass)), "…rooms RSC100 up with no gaps or repeats, 4-digit passwords", lr.map((x) => x.room));
ok(new Set(lr.map((x) => x.pass)).size > 1, "…and the passwords differ", lr.map((x) => x.pass));
v = await staff(); // the lobbies were just recreated: compare against the fresh ones
ready.splice(0, ready.length, ...seriesOf(v).filter((x) => x.status === "ready"));
const teamId = ready[0].teamA.id;
const myOpen = ready.filter((x) => x.teamA.id === teamId || x.teamB.id === teamId);
const gp = await call(memberCk(v, teamId), "GET", "/api/tournament");
ok(myOpen.length >= 2 && gp.me.lobbies.length === myOpen.length, "a team with several open series gets a lobby for each", [myOpen.length, gp.me.lobbies?.length]);
ok(gp.me.lobbies.every((l) => myOpen.some((x) => x.id === l.seriesId && x.lobby.room === l.room && x.lobby.pass === l.pass)) && gp.me.lobbies.every((l) => l.opponent && l.roundName), "…each with the right room, passcode, round and opponent", gp.me.lobbies);
const others = ready.filter((x) => !myOpen.includes(x));
ok(others.every((x) => !gp.text.includes(x.lobby.room)), "…and none of the other groups' lobbies");

// ===== the demo never has one =====
for (const f of ["public/demo-data.js", "public/demo.js"]) ok(!/lobby|RSC\d{3}\b.*pass/i.test(fs.readFileSync(f, "utf8")), `${f}: no lobby data`);

reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
