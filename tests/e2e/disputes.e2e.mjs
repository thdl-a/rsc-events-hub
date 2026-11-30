// Batch B: a dispute can carry a short note. Staff and the disputing team see it; the other team and everyone else never do.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, (e) => { console.log("FAIL crashed: " + String(e?.stack ?? e).split("\n").slice(0, 4).join(" | ")); process.exit(1); });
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
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM tournament");
const ET = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
let start = Date.now() + 26 * 3600e3; while (ET(start) < 12 || ET(start) > 22) start += 3600e3;
const D = { startTime: new Date(start).toISOString(), signupClose: new Date(start - 30 * 60e3).toISOString() };

reset();
await call(A, "POST", "/api/admin/tournament", { name: "Dispute notes", test: true });
await call(A, "PUT", "/api/admin/tournament", { config: { ...D, teamSize: 3, signupType: "solo" } });
await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
await call(A, "POST", "/api/admin/test/players", { count: 9 });
for (const s of ["signups_closed", "team_review", "live"]) await call(A, "POST", "/api/admin/tournament/status", { status: s });
sql(`UPDATE tournament SET config = json_set(config, '$.test', json('false'))`); // players can now see and report it
let v = await call(A, "GET", "/api/tournament");
const sr = v.brackets[0].bracket.series.find((x) => x.status === "ready");
ok(!!sr, "a ready series exists", v.status);
const need = Math.floor(sr.bestOf / 2) + 1;
const memberOf = (teamId) => v.teams.find((t) => t.id === teamId).members[0].rscId;
const rep = asPlayer(memberOf(sr.teamA.id)), dis = asPlayer(memberOf(sr.teamB.id)), stranger = mint("996000000000000777");
const third = v.teams.find((t) => t.id !== sr.teamA.id && t.id !== sr.teamB.id);

const freshReport = async () => {
  sql(`UPDATE reports SET status = 'overridden' WHERE series_id = ${sr.id} AND status IN ('pending','disputed')`);
  return call(rep, "POST", `/api/series/${sr.id}/report`, { us: need, them: 0 });
};
const dispute = (body) => call(dis, "POST", `/api/series/${sr.id}/dispute`, body);
const staffReport = async () => (await call(A, "GET", "/api/tournament")).brackets[0].bracket.series.find((x) => x.id === sr.id).report;

// ----- a normal dispute with a note -----
ok((await freshReport()).ok, "team A reports a result");
const NOTE = "  Game 2   disconnected \n at 3-3  ";
ok((await dispute({ note: NOTE })).ok, "team B disputes with a note");
const sRep = await staffReport();
ok(sRep.status === "disputed" && sRep.note === "Game 2 disconnected at 3-3", "staff see the note (trimmed, one line)", sRep);
const mineD = (await call(dis, "GET", "/api/tournament")).me?.series?.report;
ok(mineD?.status === "disputed" && mineD.note === "Game 2 disconnected at 3-3", "the disputing team sees its own note", mineD);
const mineR = await call(rep, "GET", "/api/tournament");
ok(mineR.me?.series?.report?.status === "disputed" && !("note" in mineR.me.series.report), "the other team (the reporter) sees the dispute but not the note", mineR.me?.series?.report);
ok(!mineR.text.includes("disconnected"), "…nowhere in its whole response");
const bystander = await call(asPlayer(third.members[0].rscId), "GET", "/api/tournament");
const bsr = bystander.brackets?.[0]?.bracket?.series.find((x) => x.id === sr.id);
ok(bsr?.report?.status === "disputed" && !("note" in bsr.report) && !bystander.text.includes("disconnected"), "a player in another series sees the dispute in the bracket, but not the note", bsr?.report);
const outsider = await call(stranger, "GET", "/api/tournament");
ok(outsider.status === 200 && !outsider.text.includes("disconnected"), "someone not in the event: note absent", outsider.status);
const anon = await call("", "GET", "/api/tournament");
ok(!anon.text.includes("disconnected"), "signed-out: note absent");
for (const p of ["/api/stats/archive", "/api/stats/seasons"]) ok(!(await call(stranger, "GET", p)).text.includes("disconnected"), `${p}: note absent`);

// ----- limits and odd input -----
await freshReport(); await dispute({ note: "x".repeat(400) });
ok((await staffReport()).note.length === 140, "a long note is cut to 140 characters", (await staffReport()).note.length);
await freshReport(); await dispute({ note: "😀".repeat(300) });
const em = (await staffReport()).note;
ok([...em].length === 140 && !/�/.test(em) && em === "😀".repeat(140), "…counted in characters, so an emoji is never cut in half", [...em].length);
await freshReport(); await dispute({ note: 12345 });
ok((await staffReport()).note === "", "a non-text note is ignored");
await freshReport(); ok((await dispute(undefined)).ok, "an older page (no body at all) can still dispute");
ok((await staffReport()).note === "" && (await call(dis, "GET", "/api/tournament")).me.series.report.note === "", "…and that dispute simply has no note");
await freshReport(); await dispute({ note: "   " });
ok((await staffReport()).note === "", "a blank note is no note");
await freshReport(); await dispute({ note: "<img src=x onerror=alert(1)>" });
ok((await staffReport()).note === "<img src=x onerror=alert(1)>", "stored as plain text (the pages escape it when drawn)");

// ----- who may dispute is unchanged -----
await freshReport();
ok((await call(rep, "POST", `/api/series/${sr.id}/dispute`, { note: "me" })).status === 403, "the reporting team still can't dispute its own report");
ok((await call(stranger, "POST", `/api/series/${sr.id}/dispute`, { note: "me" })).status === 403, "a player outside the series still can't");
ok((await staffReport()).status === "pending", "…and the report is untouched", await staffReport());

// ----- resolving it -----
await dispute({ note: "wrong score" });
const set = await call(A, "POST", `/api/admin/series/${sr.id}`, { scoreA: need, scoreB: 0 });
ok(set.ok, "staff set the result", set);
v = await call(A, "GET", "/api/tournament");
ok(v.brackets[0].bracket.series.find((x) => x.id === sr.id).report === null && !v.text.includes("wrong score"), "once resolved the dispute and its note are gone from every view");
ok(sql("SELECT COUNT(*) n FROM reports WHERE dispute_note = 'wrong score'")[0].n === 1, "(the note stays on the old report row)");

reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
