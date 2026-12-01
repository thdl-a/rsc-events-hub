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
sql("DELETE FROM audit_log");
const MEM = "998000000000000009"; const M = mint(MEM);
const HD = "998000000000000008"; const H = mint(HD);
await call(A, "POST", "/api/admin/admins", { discordId: MEM, label: "Helper", role: "member" });
await call(A, "POST", "/api/admin/admins", { discordId: HD, label: "Event Head", role: "head" });
await call(A, "POST", "/api/admin/tournament", { name: "Role UI" });
await put({ ...D, teamSize: 1, signupType: "solo" });
await call(A, "PUT", "/api/admin/seasons/1", { name: "Season 28" });
const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const open = async (who, tab, w = 1300) => {
  const pg = await br.newPage(); await pg.setViewport({ width: w, height: 900 });
  pg.on("pageerror", (e) => errs.push(tab + ": " + e.message));
  await pg.evaluateOnNewDocument((t) => { localStorage.setItem("rscev_admintab", t); }, tab);
  await pg.setCookie({ name: "session", value: who.split("=")[1], domain: "localhost", path: "/" });
  await pg.goto(B + "/admin", { waitUntil: "networkidle0" });
  return pg;
};
const tabs = (pg) => pg.$$eval("#tabs button", (b) => b.map((x) => x.textContent));
let pg = await open(A, "run");
ok(JSON.stringify(await tabs(pg)) === JSON.stringify(["Run", "Setup", "Events", "History", "Players", "Team", "Admin", "Audit log"]), "admin tabs: all of them", await tabs(pg));
await pg.close();
pg = await open(H, "run");
ok(JSON.stringify(await tabs(pg)) === JSON.stringify(["Run", "Setup", "Events", "History", "Players", "Team", "Audit log"]), "Events Committee Head tabs: all but Admin (site settings)", await tabs(pg));
ok(/Delete draft/.test(await pg.evaluate(() => document.body.innerText)), "Head: can delete a draft");
await pg.close();
pg = await open(H, "season");
ok(!/Contracts sheet|Maintenance mode/.test(await pg.evaluate(() => document.body.innerText)), "Head: a stale Admin tab falls back, no site settings shown");
await pg.close();
pg = await open(H, "team");
{ const t = await pg.evaluate(() => document.body.innerText);
  const dels = await pg.$$eval("[data-del]", (b) => b.map((x) => x.dataset.del));
  const opts = await pg.$$eval("#newRole option", (o) => o.map((x) => x.value));
  ok(dels.length === 1 && dels[0] === MEM, "Head team tab: a remove button only on the committee member's row", dels);
  ok(!(await pg.$("[data-role]")) && JSON.stringify(opts) === '["member"]', "…no role dropdowns, and new staff can only be added as members", opts);
  ok(/Events Committee Head/.test(t) && /\bAdmin\b/.test(t), "…and the roles are named", t.slice(0, 300)); }
await pg.screenshot({ path: `${process.argv[4]}/r5-head-team.png` });
await pg.close();
pg = await open(M, "run");
ok(JSON.stringify(await tabs(pg)) === JSON.stringify(["Run", "Setup", "Events", "History", "Team"]), "member tabs: Run, Setup, Events, History, Team", await tabs(pg));
ok(/Delete draft/.test(await pg.evaluate(() => document.body.innerText)) === false, "member: no 'Delete draft' button");
await pg.close();
pg = await open(M, "season");
ok(JSON.stringify(await tabs(pg)).includes("Run") && !/Contracts sheet/.test(await pg.evaluate(() => document.body.innerText)), "member: stale head-only tab falls back");
await pg.close();
pg = await open(M, "history");
let txt = await pg.evaluate(() => document.body.innerText);
ok(/Seasons/.test(txt) && !/Add season/.test(txt) && !/Save points/.test(txt) && /1st 100/.test(txt), "member history: read-only seasons and points");
await pg.screenshot({ path: `${process.argv[4]}/r1-member-history.png`, fullPage: true });
await pg.close();
pg = await open(M, "team");
txt = await pg.evaluate(() => document.body.innerText);
ok(/Events Committee Member/.test(txt) && /Events Committee Head/.test(txt) && !(await pg.$("[data-del], [data-role], #addAdmin")) && /Only an Events Committee Head or an Admin/.test(txt), "member team tab: sees roles, no controls");
await pg.screenshot({ path: `${process.argv[4]}/r2-member-team.png` });
await pg.close();
pg = await open(A, "team");
await pg.screenshot({ path: `${process.argv[4]}/r3-head-team.png` });
await pg.select(`[data-role="${MEM}"]`, "head"); await new Promise((r) => setTimeout(r, 1000));
ok((await call(A, "GET", "/api/admin/admins")).admins.find((a) => a.discordId === MEM).role === "head", "admin changes a role from the dropdown");
ok((await pg.$$eval("#newRole option", (o) => o.map((x) => x.value))).join() === "admin,head,member" && !(await pg.$('[data-role="998000000000000001"]')), "admin: may add any role; no dropdown on their own (protected) row");
await pg.select(`[data-role="${MEM}"]`, "member"); await new Promise((r) => setTimeout(r, 1000));
await pg.close();
pg = await open(A, "audit");
txt = await pg.evaluate(() => document.body.innerText);
ok(/Audit log/.test(txt) && /Added or changed staff/.test(txt) && !!(await pg.$("#clearAudit")), "admin audit tab lists changes, with Clear log");
await pg.close();
pg = await open(H, "audit");
ok(/Added or changed staff/.test(await pg.evaluate(() => document.body.innerText)) && !(await pg.$("#clearAudit")), "Head audit tab: reads the log, no Clear log button");
await pg.screenshot({ path: `${process.argv[4]}/r4-audit.png`, fullPage: true });
await pg.close();
ok(!errs.length, "no JS errors", errs);
await br.close();
await call(A, "DELETE", "/api/admin/admins/" + MEM); await call(A, "DELETE", "/api/admin/admins/" + HD);
reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
