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


import { writeFileSync } from "node:fs";
sql("DELETE FROM audit_log; DELETE FROM admins WHERE discord_id != '998000000000000001'");
const dl = async (who, p) => { const r = await fetch(B + p, { headers: who ? { Cookie: who, Origin: B } : {} }); return { status: r.status, type: r.headers.get("content-type"), disp: r.headers.get("content-disposition"), buf: Buffer.from(await r.arrayBuffer()) }; };
// A split event with two brackets + a Swiss event
await setup("Export Cup: Test", { teamSize: 1, signupType: "solo", split: "tier", offered: ["Veteran", "Rival"] }, [...T("Veteran").slice(0, 4), ...T("Rival").slice(0, 4)]);
let v = await view();
await status("live", { formats: fm(v, "single") });
v = await playAll();
ok(v.status === "complete" && v.eventId, "event complete");
let f = await dl(A, `/api/admin/events/${v.eventId}/export`);
ok(f.status === 200 && /spreadsheetml\.sheet/.test(f.type) && /\.xlsx"/.test(f.disp), "head: downloads .xlsx", [f.status, f.type, f.disp]);
ok(f.buf.subarray(0, 4).toString("hex") === "504b0304", "file is a zip");
writeFileSync(`${process.argv[4]}/export.xlsx`, f.buf);
ok((await dl(null, `/api/admin/events/${v.eventId}/export`)).status === 401, "signed out: 401");
ok((await dl(people[5].c, `/api/admin/events/${v.eventId}/export`)).status === 403, "player: 403");
await call(A, "POST", "/api/admin/admins", { discordId: "998000000000000004", role: "member" });
ok((await dl(mint("998000000000000004"), `/api/admin/events/${v.eventId}/export`)).status === 200, "committee member: can export");
ok((await dl(A, `/api/admin/events/999999/export`)).status === 404, "unknown event: 404");
await call(A, "DELETE", "/api/admin/admins/998000000000000004");
ok((await call(A, "DELETE", "/api/admin/tournament")).ok && (await dl(A, `/api/admin/events/${v.eventId}/export`)).status === 200, "export still works after clearing (history)");
reset(); sql("DELETE FROM admins WHERE discord_id != '998000000000000001'");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
