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

// ===== 1. Single elimination, 6 players (byes) =====
let v0 = await call(A, "POST", "/api/admin/tournament", { name: "S1" });
let v = await view();
ok(v.config.season === null && v.config.eventNumber === null && v.auto.season === 28 && v.auto.eventNumber === 1, "new tournament: season and number blank, auto shows Season 28 #1", [v.config, v.auto]);
reset();
v = await finish("Weekly 1", { teamSize: 1, signupType: "solo" }, T("Rival").slice(0, 6), "single");
ok(v.status === "complete", "tournament complete");
let ev = await pub("/api/stats/archive");
ok(ev.events?.length === 1 && ev.events[0].season === 28 && ev.events[0].number === 1 && ev.events[0].name === "Weekly 1", "archived on completion: S28 #1", ev);
const eid = ev.events[0].id;
ok(ev.events[0].champions.length === 1 && ev.events[0].champions[0].players.length === 1, "champion listed");
let d = await pub(`/api/stats/archive/${eid}`);
ok(JSON.stringify(count(labels(d))) === JSON.stringify({ "1st": 1, "2nd": 1, "3rd–4th": 2, "5th–6th": 2 }), "placements: 1st, 2nd, 3rd–4th ×2, 5th–6th ×2", labels(d));
const champ = d.brackets[0].entries[0];
ok(champ.points === 100 + 5 * champ.sw && champ.sw >= 2, "champion points = 100 + 5 per series won", champ);
const fifth = d.brackets[0].entries.find((e) => e.place === "5th–6th");
ok(fifth.points === 35 && fifth.sw === 0, "quarterfinal losers (5th–6th): 35 points", fifth);
ok(d.brackets[0].entries.every((e) => e.players[0].tier === "Rival" && e.players[0].name), "player snapshot: name, tier");
ok(!JSON.stringify(d).includes('"mmr"') && !JSON.stringify(await pub(`/api/stats/players/${champ.players[0].rscId}`)).includes('"mmr"'), "stats answers never carry MMR");
ok(d.brackets[0].results.length === 5 && d.brackets[0].results.some((r) => r.roundName === "Final"), "5 results (byes excluded), round names kept", d.brackets[0].results.map((r) => r.roundName));
let lb = await pub("/api/stats/leaderboard?season=28");
ok(lb.rows.length === 6 && lb.rows[0].rscId === champ.players[0].rscId && lb.rows[0].titles === 1, "leaderboard: 6 players, champion first");
// home summary: last event recap, top 5, viewer's own season card (zero state for an unlinked viewer)
{
  const h = await call(A, "GET", "/api/home");
  ok(h.lastEvent?.id === eid && h.lastEvent.name === "Weekly 1" && h.lastEvent.champions?.length === 1, "home: last event recap", h.lastEvent);
  ok(h.top.length === 5 && h.top[0].rscId === lb.rows[0].rscId && h.seasonPlayers === 6, "home: top 5 of 6, champion first", h.top);
  ok(h.me === null, "home: viewer without a link gets no season card data", h.me);
  const mine = people.find((p) => p.rsc === champ.players[0].rscId);
  const hc = await call(mine.c, "GET", "/api/home");
  ok(hc.me?.played === true && hc.me.season?.rank === 1 && hc.me.season.of === 6 && hc.me.season.titles === 1, "home: champion's own season card", hc.me);
  const loser = people.find((p) => p.rsc === lb.rows[5].rscId);
  const hl = await call(loser.c, "GET", "/api/home");
  ok(hl.me?.season?.rank >= 2 && hl.me.allTime?.events === 1, "home: other player's own card", hl.me);
  ok(hc.hof?.rscId === champ.players[0].rscId && hc.hof.titles === 1, "home: all-time title leader", hc.hof);
  const anon = await fetch(B + "/api/home");
  ok(anon.status === 200 || anon.status === 401 || anon.status === 403, "home: signed-out request answered without error", anon.status);
}
const t34 = lb.rows.filter((r) => r.bestLabel === "3rd–4th");
ok(t34.length === 2 && t34[0].rank === t34[1].rank || t34[0].points !== t34[1].points, "equal results share a rank", t34);
// admin flips the final after completion → same event id, champion swapped
let b = await bv();
const final = b.series.find((x) => x.roundName === "Final");
ok((await set(final.id, 0, 4)).ok, "admin flips the final after completion");
ev = await pub("/api/stats/archive");
d = await pub(`/api/stats/archive/${eid}`);
ok(ev.events.length === 1 && ev.events[0].id === eid && d.brackets[0].entries[0].players[0].rscId !== champ.players[0].rscId, "history rewritten in place (same event, new champion)");
// clear the final → not complete → removed from history; re-report → back
ok((await call(A, "POST", `/api/admin/series/${final.id}`, { clear: true })).ok, "admin clears the final");
ok((await view()).status === "live" && (await pub("/api/stats/archive")).events.length === 0, "cleared final: event removed from history");
await set(final.id, 4, 0);
ok((await pub("/api/stats/archive")).events.length === 1, "re-reported: archived again");
// admin edits the archived event; a later result change keeps the edits
ev = await pub("/api/stats/archive");
ok((await call(A, "PUT", `/api/admin/events/${ev.events[0].id}`, { name: "Weekly One", number: 4 })).ok, "admin edits archived name/number");
await set(final.id, 4, 1);
ev = await pub("/api/stats/archive");
ok(ev.events[0].name === "Weekly One" && ev.events[0].number === 4, "edits survive a later result change", ev.events[0]);
// player page
const pid = champ.players[0].rscId;
let pp = await pub(`/api/stats/players/${pid}`);
ok(pp.history?.length === 1 && pp.allTime.rank === 1 && pp.history[0].place === "1st" && pp.seasons[0].season === 28, "player page: history, all-time rank, season", pp);
ok((await pub("/api/stats/players/RSC999999999")).error, "unknown player: 404 message");
// clear the finished tournament: history stays
ok((await call(A, "DELETE", "/api/admin/tournament")).ok, "clear finished tournament");
ok(!(await view()).exists && (await pub("/api/stats/archive")).events.length === 1, "live data gone, history kept");
await call(A, "POST", "/api/admin/tournament", { name: "next" });
ok((await view()).auto.eventNumber === 5, "next event number follows the archived one (#5)", (await view()).auto);
reset();

// ===== 2. Swiss 8 (3v3): eliminated teams placed by record =====
v = await finish("Swiss Cup", { teamSize: 3, signupType: "solo" }, T("Veteran"), "swiss");
ev = await pub("/api/stats/archive");
d = await pub(`/api/stats/archive/${ev.events[0].id}`);
ok(JSON.stringify(count(labels(d))) === JSON.stringify({ "1st": 1, "2nd": 1, "3rd–4th": 2, "5th–6th": 2, "7th–8th": 2 }), "Swiss placements: playoff, then 1-2 teams (5th–6th), 0-2 teams (7th–8th)", labels(d));
ok(d.brackets[0].entries.find((e) => e.place === "7th–8th").sw === 0 && d.brackets[0].entries.find((e) => e.place === "5th–6th").sw === 1, "records match places");
ok(d.brackets[0].entries.every((e) => e.players.length === 3), "3 players per entry");
ok(d.brackets[0].results.filter((r) => r.stage === "S").length === 10, "10 Swiss results stored", d.brackets[0].results.length);
reset();

// ===== 3. Groups (1v1): 3rds tie, 4ths tie =====
v = await finish("Groups Cup", { teamSize: 1, signupType: "solo" }, T("Rival").slice(0, 8), "groups");
ev = await pub("/api/stats/archive");
d = await pub(`/api/stats/archive/${ev.events[0].id}`);
ok(JSON.stringify(count(labels(d))) === JSON.stringify({ "1st": 1, "2nd": 1, "3rd–4th": 2, "5th–6th": 2, "7th–8th": 2 }), "groups placements", labels(d));
reset();

// ===== 4. Double elimination, 4 players =====
v = await finish("Double Cup", { teamSize: 1, signupType: "solo" }, T("Rival").slice(0, 4), "double");
ok(v.status === "complete", "double complete");
ev = await pub("/api/stats/archive");
d = await pub(`/api/stats/archive/${ev.events[0].id}`);
ok(JSON.stringify(labels(d)) === JSON.stringify(["1st", "2nd", "3rd", "4th"]), "double placements: 1st 2nd 3rd 4th", labels(d));
reset();

// ===== 5. Tier split: tier leaderboard uses the bracket tier =====
await setup("Split Cup", { teamSize: 1, signupType: "solo", split: "tier", offered: ["Veteran", "Rival"] }, [...T("Veteran").slice(0, 4), ...T("Rival").slice(0, 4)]);
v = await view();
ok(v.brackets.length === 2, "two brackets", v.brackets.map((x) => x.name));
await status("live", { formats: fm(v, "single") });
v = await playAll();
ok(v.status === "complete", "split event complete");
lb = await pub("/api/stats/leaderboard?tier=Rival");
ok(lb.rows.length === 8 && lb.rows.every((r) => r.tier === "Rival"), "Rival leaderboard: Rival players only", lb.rows.length);
lb = await pub("/api/stats/leaderboard?tier=Veteran&season=28");
ok(lb.rows.length === 24 && lb.rows.every((r) => r.tier === "Veteran"), "Veteran leaderboard: Veteran players only", lb.rows.length);
ok((await pub("/api/stats/leaderboard?size=3")).rows.length === 24 && (await pub("/api/stats/leaderboard?size=1")).rows.length === 12, "team size filter");
ev = await pub("/api/stats/archive");
const split = ev.events.find((e) => e.name === "Split Cup");
ok(split.champions.length === 2, "one champion per bracket");
// bracket weight
d = await pub(`/api/stats/archive/${split.id}`);
const rivalB = d.brackets.find((x) => /Rival/.test(x.name));
const before = rivalB.entries[0].points;
ok((await call(A, "PUT", `/api/admin/events/${split.id}`, { weights: { [rivalB.id]: 0.5 } })).ok, "set bracket weight 0.5");
d = await pub(`/api/stats/archive/${split.id}`);
ok(d.brackets.find((x) => x.id === rivalB.id).entries[0].points === before / 2, "weight halves points", [before, d.brackets.find((x) => x.id === rivalB.id).entries[0].points]);
reset();

// ===== 5b. Playing up: Rival players in a Veteran-only bracket count toward Veteran =====
const upR = T("Rival").slice(4, 8);
const rBefore = (await pub("/api/stats/leaderboard?tier=Rival")).rows;
await setup("Play Up", { teamSize: 1, signupType: "solo", split: "tier", offered: ["Veteran"] }, [...T("Veteran").slice(4, 8), ...upR]);
v = await view();
await status("live", { formats: fm(v, "single") });
v = await playAll();
ev = await pub("/api/stats/archive");
d = await pub(`/api/stats/archive/${ev.events[0].id}`);
ok(d.event.name === "Play Up" && d.brackets.length === 1, "play-up event archived");
const vlb = (await pub("/api/stats/leaderboard?tier=Veteran")).rows.map((r) => r.rscId);
const rlb = (await pub("/api/stats/leaderboard?tier=Rival")).rows;
ok(upR.every((p) => vlb.includes(p.rsc)), "Rival players who played up appear on the Veteran leaderboard");
ok(upR.every((p) => rlb.find((r) => r.rscId === p.rsc)?.events === rBefore.find((r) => r.rscId === p.rsc)?.events), "…and their Rival-tier record doesn't include it");
reset();

// ===== 6. Points config, seasons =====
const p0 = (await pub("/api/stats/leaderboard")).rows[0].points;
ok((await call(A, "PUT", "/api/admin/points", { first: 200, second: 70, top4: 50, top8: 35, played: 20, series_win: 5 })).ok, "edit points");
const p1 = (await pub("/api/stats/leaderboard")).rows[0];
ok(p1.points > p0, "leaderboard recomputed with new points", [p0, p1.points]);
ok((await call(A, "PUT", "/api/admin/points", { first: -1, second: 70, top4: 50, top8: 35, played: 20, series_win: 5 })).status === 400, "negative points rejected");
await call(A, "PUT", "/api/admin/points", { first: 100, second: 70, top4: 50, top8: 35, played: 20, series_win: 5 });
ok((await call(A, "POST", "/api/admin/seasons", { number: 29, current: true })).ok, "add Season 29 as current");
ok((await call(A, "POST", "/api/admin/seasons", { number: 29 })).status === 409, "duplicate season rejected");
await call(A, "POST", "/api/admin/tournament", { name: "S29" });
v = await view();
ok(v.auto.season === 29 && v.auto.eventNumber === 1, "new tournament: auto shows Season 29 #1", v.auto);
reset();
let h = await get("/api/admin/history");
const s28 = h.seasonList.find((s) => s.number === 28);
ok((await call(A, "DELETE", `/api/admin/seasons/${s28.id}`)).status === 400, "can't delete a season with events");
ok((await pub("/api/stats/leaderboard?season=29")).rows.length === 0 && (await pub("/api/stats/leaderboard?season=28")).rows.length > 0, "season filter");
const meta = await pub("/api/stats/meta");
ok(meta.current === 29 && meta.seasons.length === 2 && meta.points.first === 100, "meta: seasons, current, points");
let hof = await pub("/api/stats/hof");
ok(hof.titles.length > 0 && hof.seasonLeaders.length === 1 && hof.seasonLeaders[0].top.length === 3, "hall of fame");
// public can't write
ok((await call("", "PUT", "/api/admin/points", { first: 1 })).status === 401 || (await call("", "PUT", "/api/admin/points", { first: 1 })).status === 403, "points edit needs admin");
ok((await call(A, "DELETE", `/api/admin/events/${split.id}`)).ok && !(await pub("/api/stats/archive")).events.some((e) => e.id === split.id), "admin deletes an archived event");

// ===== 7. Unofficial (test) events =====
sql("DELETE FROM seasons WHERE number != 28; UPDATE seasons SET current = 1");
await call(A, "POST", "/api/admin/tournament", { name: "Test Run" });
const nBefore = (await view()).auto.eventNumber;
reset();
const lbBefore = (await pub("/api/stats/leaderboard?season=28")).rows;
const evBefore = (await pub("/api/stats/archive")).events.length;
v = await finish("Test Run", { teamSize: 1, signupType: "solo", official: false }, T("Rival").slice(0, 4), "single");
ok(v.status === "complete" && v.config.official === false && v.eventId, "unofficial event finishes and is archived");
ok((await pub("/api/stats/archive")).events.length === evBefore, "unofficial: not in the public events list");
const lbAfter = (await pub("/api/stats/leaderboard?season=28")).rows;
ok(JSON.stringify(lbAfter.map((r) => [r.rscId, r.events, r.points])) === JSON.stringify(lbBefore.map((r) => [r.rscId, r.events, r.points])), "unofficial: leaderboard unchanged");
d = await pub(`/api/stats/archive/${v.eventId}`);
ok(d.event.official === 0 && d.event.number === null, "unofficial event page still reachable, no event number", d.event);
h = await get("/api/admin/history");
ok(h.events.some((e) => e.id === v.eventId && !e.official), "admin history lists it as unofficial");
// numbering: the next official event isn't pushed back by the test
await call(A, "DELETE", "/api/admin/tournament");
await call(A, "POST", "/api/admin/tournament", { name: "After Test" });
ok((await view()).auto.eventNumber === nBefore, "test event doesn't use up an event number", [(await view()).auto.eventNumber, nBefore]);
reset();
// make it official → joins stats with the next number; unofficial again → leaves
ok((await call(A, "PUT", `/api/admin/events/${v.eventId}`, { official: true })).ok, "make official");
d = await pub(`/api/stats/archive/${v.eventId}`);
ok(d.event.official === 1 && d.event.number === nBefore && (await pub("/api/stats/archive")).events.length === evBefore + 1, "now official: listed, numbered");
ok((await pub("/api/stats/leaderboard?season=28")).rows.some((r, i) => JSON.stringify([r.events, r.points]) !== JSON.stringify([lbBefore.find((x) => x.rscId === r.rscId)?.events, lbBefore.find((x) => x.rscId === r.rscId)?.points])), "leaderboard now includes it");
ok((await call(A, "PUT", `/api/admin/events/${v.eventId}`, { official: false })).ok && (await pub("/api/stats/archive")).events.length === evBefore, "unofficial again: removed from stats");
ok(JSON.stringify((await pub("/api/stats/leaderboard?season=28")).rows.map((r) => [r.rscId, r.points])) === JSON.stringify(lbBefore.map((r) => [r.rscId, r.points])), "leaderboard back to before");
sql("DELETE FROM seasons WHERE number != 28; UPDATE seasons SET current = 1");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
