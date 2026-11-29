import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE, OUT] = process.argv.slice(2); process.chdir(ROOT);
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


import puppeteer from "puppeteer-core";
let v = await finish("Friday Cup", { teamSize: 2, signupType: "solo" }, T("Rival").slice(0, 8), "single");
ok(v.status === "complete" && v.eventId, "finished tournament has an event id");
const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const shot = async (who, url, file, w = 1300, tab = null, full = true) => {
  const pg = await br.newPage(); await pg.setViewport({ width: w, height: 900 });
  pg.on("pageerror", (e) => errs.push(file + ": " + e.message));
  pg.on("console", (m) => { if (m.type() === "error") errs.push(file + ": " + m.text()); });
  if (tab) await pg.evaluateOnNewDocument((t) => localStorage.setItem("rscev_admintab", t), tab);
  if (who) await pg.setCookie({ name: "session", value: who.split("=")[1], domain: "localhost", path: "/" });
  await pg.goto(B + url, { waitUntil: "networkidle0" });
  await pg.screenshot({ path: `${OUT}/${file}.png`, fullPage: full });
  const t = await pg.evaluate(() => document.body.innerText); await pg.close(); return t;
};
let txt = await shot(null, "/stats", "t1-leaderboard");
ok(/Leaderboard/.test(txt) && /Points: 1st 100/.test(txt) && /Season 28/.test(txt), "leaderboard page (logged out)");
txt = await shot(null, "/stats?tab=tiers&tier=Veteran", "t2-tiers");
ok(/Leaderboard by tier/.test(txt) && /Veteran/.test(txt), "by-tier page");
txt = await shot(null, "/stats?tab=events", "t3-events");
ok(/Friday Cup/.test(txt) && /Swiss Cup/.test(txt), "events page");
txt = await shot(null, "/stats?tab=hof", "t4-hof");
ok(/Most titles/.test(txt) && /Season leaders/.test(txt), "hall of fame");
const ev = (await pub("/api/stats/archive")).events;
const swiss = ev.find((e) => e.name === "Swiss Cup");
txt = await shot(null, `/stats?event=${swiss.id}`, "t5-event-swiss");
ok(/7th–8th/.test(txt) && /Results \(/.test(txt), "event page (Swiss)");
const pid = (await pub(`/api/stats/archive/${swiss.id}`)).brackets[0].entries[0].players[0].rscId;
txt = await shot(null, `/stats?player=${pid}`, "t6-player");
ok(/All-time rank/.test(txt) && /Event history/.test(txt) && /Frequent teammates/.test(txt), "player page");
txt = await shot(null, `/stats?player=${pid}`, "t7-player-mobile", 390);
txt = await shot(null, "/stats", "t8-leaderboard-mobile", 390);
const mob = await (async () => { const pg = await br.newPage(); await pg.setViewport({ width: 390, height: 800 }); await pg.goto(B + "/stats", { waitUntil: "networkidle0" }); const w = await pg.evaluate(() => document.documentElement.scrollWidth); await pg.close(); return w; })();
ok(mob <= 390, "no horizontal page scroll on mobile", mob);
txt = await shot(A, "/admin", "t9-admin-run", 1300, "run", false);
ok(/Clear tournament/.test(txt) && /saved to history/.test(txt), "admin run: saved banner + clear button");
txt = await shot(A, "/admin", "t10-admin-history", 1300, "history");
ok(/Seasons/.test(txt) && /Archived events/.test(txt) && /Friday Cup/.test(txt), "admin history tab");
txt = await shot(people[0].c, "/", "t11-home-complete", 1300, null, false);
ok(/event page/.test(txt) && /Stats/.test(txt), "home: event-page link + Stats header link");
// Empty home (no tournament): last event, own season card, top 5, how-it-works. Desktop and phone width.
reset();
const champCookie = people.find((p) => p.c)?.c;
for (const [w, name] of [[1300, "t12-home-empty"], [375, "t12-home-empty-mobile"]]) {
  const t = await shot(champCookie, "/", name, w);
  ok(/Nothing scheduled right now/.test(t) && /Last event/.test(t) && /Your season/.test(t) && /Season top 5/.test(t) && /How events work/.test(t), `empty home (${w}px): all five cards`, t.slice(0, 300));
}
ok(!errs.length, "no JS errors", errs);
await br.close();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
