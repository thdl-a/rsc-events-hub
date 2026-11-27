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
const want = { Veteran: 24, Rival: 6 };
let n = 0; const people = [];
for (const [tier, k] of Object.entries(want)) for (const r of rows.filter((x) => x[9] === tier).slice(0, k)) people.push({ d: String(993000000000000001n + BigInt(n++)), rsc: r[0], tier, mmr: Number(r[5]) });
sql(people.map((p) => `INSERT INTO links (discord_id, rsc_id) VALUES ('${p.d}','${p.rsc}')`).join(";"));
people.forEach((p) => (p.c = mint(p.d)));
const T = (tier) => people.filter((p) => p.tier === tier);
const A = mint("998000000000000001");
const put = (config) => call(A, "PUT", "/api/admin/tournament", { config });
const status = (s, extra = {}) => call(A, "POST", "/api/admin/tournament/status", { status: s, ...extra });
const view = (who = A) => call(who, "GET", "/api/tournament");
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM tournament");


const all = () => people;
const bv = async () => { const v = await view(); return v.brackets[0].bracket; };
const S = (b, name, slot = 0) => b.series.find((x) => x.roundName === name && x.slot === slot);
const set = (id, a, b) => call(A, "POST", `/api/admin/series/${id}`, { scoreA: a, scoreB: b });
const cookieOfTeam = (v, tid) => people.find((p) => v.teams.find((t) => t.id === tid)?.members.some((m) => m.rscId === p.rsc))?.c;
const fm = (v, f) => Object.fromEntries(v.brackets.map((b) => [b.id, f]));


import puppeteer from "puppeteer-core";
await call(A, "POST", "/api/admin/tournament", { name: "Double" });
await put({ ...D, teamSize: 3, signupType: "solo" });
await status("signups_open");
const ps = T("Veteran");
for (const p of ps) await call(p.c, "POST", "/api/tournament/signup");
await status("signups_closed"); await status("team_review");
let v = await view();
await status("live", { formats: fm(v, "double") });
for (let i = 0; i < 12; i++) {
  const b = await bv(); const r = b.series.filter((x) => x.status === "ready" && x.bracket !== "GF");
  if (!r.length) break;
  for (const x of r) await set(x.id, x.bracket === "W" ? Math.floor(x.bestOf / 2) + 1 : 1, x.bracket === "W" ? 1 : Math.floor(x.bestOf / 2) + 1);
}
v = await view();
const gf = v.brackets[0].bracket.series.find((x) => x.bracket === "GF");
const loC = cookieOfTeam(v, gf.teamB.id);
const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const shot = async (who, url, tab, file, w) => {
  const pg = await br.newPage(); await pg.setViewport({ width: w, height: 900 });
  pg.on("pageerror", (e) => errs.push(file + ": " + e.message));
  if (tab) await pg.evaluateOnNewDocument((t) => localStorage.setItem("rscev_admintab", t), tab);
  await pg.setCookie({ name: "session", value: who.split("=")[1], domain: "localhost", path: "/" });
  await pg.goto(B + url, { waitUntil: "networkidle0" });
  if (tab) { await pg.click(`[data-series="${gf.id}"]`); await new Promise((r) => setTimeout(r, 200)); }
  await pg.screenshot({ path: `${OUT}/${file}.png`, fullPage: true });
  const txt = await pg.evaluate(() => document.body.innerText); await pg.close(); return txt;
};
let txt = await shot(A, "/admin", "run", "d1-admin", 1300);
ok(/Upper bracket/.test(txt) && /Lower bracket/.test(txt) && /Grand Final/.test(txt) && /starts 1-0/.test(txt), "admin shows upper, lower, grand final and the head start");
txt = await shot(loC, "/", null, "d2-public-lower-team", 420);
ok(/Grand Final/.test(txt) && /starts 1-0/.test(txt), "lower team's series card explains the head start");
ok(!errs.length, "no JS errors", errs);
await br.close(); reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
