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
  const r = await put({ ...D, bestOf: { default: 5, semis: 5, final: 7, swiss: 5 }, ...cfg });
  await status("signups_open");
  for (const p of players) await call(p.c, "POST", "/api/tournament/signup");
  await status("signups_closed"); await status("team_review");
  return r;
};
// Play every ready Swiss series: side a wins 3-1 unless `pick` says otherwise.
const playSwissRound = async (pick = () => "a") => { const b = await bv(); for (const x of b.series.filter((s) => s.bracket === "S" && s.status === "ready")) { const w = pick(x); await set(x.id, w === "a" ? 3 : 1, w === "a" ? 1 : 3); } };


import puppeteer from "puppeteer-core";
await setup("Swiss 8", { teamSize: 3, signupType: "solo" }, T("Veteran"));
let v = await view();
await status("live", { formats: fm(v, "swiss") });
await playSwissRound(); await playSwissRound();
v = await view();
const b = v.brackets[0].bracket;
const r3 = b.series.find((x) => x.bracket === "S" && x.round === 3);
const pc = cookieOfTeam(v, r3.teamA.id);
const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const shot = async (who, url, tab, file, w, full = true) => {
  const pg = await br.newPage(); await pg.setViewport({ width: w, height: 900 });
  pg.on("pageerror", (e) => errs.push(file + ": " + e.message));
  if (tab) await pg.evaluateOnNewDocument((t) => localStorage.setItem("rscev_admintab", t), tab);
  await pg.setCookie({ name: "session", value: who.split("=")[1], domain: "localhost", path: "/" });
  await pg.goto(B + url, { waitUntil: "networkidle0" }); await pg.screenshot({ path: `${OUT}/${file}.png`, fullPage: full });
  const t = await pg.evaluate(() => document.body.innerText); await pg.close(); return t;
};
let txt = await shot(A, "/admin", "run", "s1-admin-swiss", 1300);
ok(/Swiss Round 3/i.test(txt) && /Advanced/.test(txt) && /1-1 pool/.test(txt) && /seeded when Swiss ends/.test(txt), "admin: Swiss standings, rounds with pools, playoff note");
txt = await shot(pc, "/", null, "s2-player-swiss", 420);
ok(/Swiss Round 3/.test(txt) && /Bo5, first to 3/.test(txt), "player: current Swiss series card");
await status("team_review");
txt = await shot(A, "/admin", "setup", "s3-setup", 1300, false);
ok(/Series length/.test(txt) && /Bo\d \/ Bo\d \/ Bo\d/.test(txt), "setup: series length is folded, summary shows the lengths");
ok(!errs.length, "no JS errors", errs);
await br.close(); reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
