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
import puppeteer from "puppeteer-core";
const vets = T("Veteran").slice(0, 6), R1 = T("Rival")[0];
await setup("Sub UI", { teamSize: 3, signupType: "solo" }, vets);
let v = await view(); await status("live", { formats: fm(v, "single") });
const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const pg = await br.newPage(); await pg.setViewport({ width: 1300, height: 900 });
const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
await pg.setCookie({ name: "session", value: A.split("=")[1], domain: "localhost", path: "/" });
await pg.goto(B + "/admin", { waitUntil: "load" }); await pg.waitForSelector(".steps");
const nb = await pg.$$eval("[data-sub]", (x) => x.length);
ok(nb === 6, "a sub button per player on a live 3v3", nb);
pg.on("dialog", (d) => d.accept(d.type() === "prompt" ? R1.rsc : undefined));
const outName = await pg.$eval("[data-sub]", (b) => b.dataset.who);
await pg.click("[data-sub]");
await pg.waitForFunction((rsc) => document.querySelector("main").innerText.includes("Sub: ") , { timeout: 10000 }, R1.rsc).catch(() => {});
const txt = await pg.evaluate(() => document.querySelector("main").innerText);
ok(new RegExp(`Sub: .+ in for ${outName}`).test(txt) && txt.includes(R1.rsc), "after the prompt: roster shows the sub and the note", txt.slice(0, 600));
await pg.screenshot({ path: process.argv[4] ?? "/tmp/sub.png" });
const home = await br.newPage(); await home.setCookie({ name: "session", value: R1.c.split("=")[1], domain: "localhost", path: "/" });
await home.goto(B + "/", { waitUntil: "load" }); await home.waitForSelector("#tournament .box");
ok(/subbed in for/.test(await home.evaluate(() => document.querySelector("main").innerText)), "public page shows the sub");
ok(!errs.length, "no page errors", errs);
await br.close();
reset(); sql("DELETE FROM team_subs");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
