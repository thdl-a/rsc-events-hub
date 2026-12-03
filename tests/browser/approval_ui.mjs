// Browser: a member's event waiting for approval. The member sees the waiting message and no Start button; a Head sees
// an Approve button and the Start button; after approving, the member gets the Start button back.
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, (e) => { console.log("FAIL crashed: " + String(e?.stack ?? e).split("\n").slice(0, 3).join(" | ")); process.exit(1); });
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
import puppeteer from "puppeteer-core";
const [ROOT, STATE, OUT] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "u" + id.slice(-3), exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url"); return `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const cookie = (v) => `session=${v}`;
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: cookie(who), Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { ...(await r.json().catch(() => ({}))), http: r.status }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const HEAD = "998000000000000021", MEM = "998000000000000022";
const H = mint(HEAD), M = mint(MEM);
sql(`INSERT OR REPLACE INTO admins (discord_id, label, role) VALUES ('${HEAD}', 'approval head', 'head'), ('${MEM}', 'approval member', 'member')`);
const reset = () => sql(["reports", "series", "team_members", "teams", "signups", "brackets", "team_leaves", "team_subs", "test_players", "lobbies", "tournament"].map((t) => `DELETE FROM ${t}`).join("; ") + "; DELETE FROM links WHERE discord_id LIKE '997%'");
const MSG = "This event is waiting approval from the Events Committee Head or an RSC Admin.";
const ET = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
let start = Date.now() + 26 * 3600e3; while (ET(start) < 12 || ET(start) > 22) start += 3600e3;
const D = { startTime: new Date(start).toISOString(), signupClose: new Date(start - 30 * 60e3).toISOString(), teamSize: 3, signupType: "solo" };

// A member's event in team review (a test event with the approval flag set by hand, so test players can fill it).
reset();
await call(M, "POST", "/api/admin/tournament", { name: "Member Cup", test: true });
sql("UPDATE tournament SET needs_approval = 1");
await call(M, "PUT", "/api/admin/tournament", { config: D });
for (const s of ["signups_open"]) await call(M, "POST", "/api/admin/tournament/status", { status: s });
await call(M, "POST", "/api/admin/test/players", { count: 12 });
for (const s of ["signups_closed", "team_review"]) await call(M, "POST", "/api/admin/tournament/status", { status: s });

const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const open = async (who) => {
  const ctx = await br.createBrowserContext(); // own cookies per person
  const pg = await ctx.newPage(); await pg.setViewport({ width: 1300, height: 900 });
  pg.on("pageerror", (e) => errs.push(e.message));
  pg.on("dialog", (d) => d.accept());
  await pg.evaluateOnNewDocument(() => { localStorage.setItem("rscev_admintab", "run"); });
  await pg.setCookie({ name: "session", value: who, domain: "localhost", path: "/" });
  await pg.goto(B + "/admin", { waitUntil: "networkidle0" });
  return pg;
};
const view = (pg) => pg.evaluate(() => ({
  msg: document.querySelector("#approvalMsg")?.innerText ?? null,
  start: !!document.querySelector('[data-status="live"]'),
  approve: !!document.querySelector("#approveT"),
  text: document.querySelector("#app").innerText,
}));

// member, waiting
let pm = await open(M);
let v = await view(pm);
ok(v.msg === MSG, "member: sees the waiting message", v.msg);
ok(!v.start && !v.approve, "member: no Start bracket button and no Approve button", v);
await pm.screenshot({ path: `${OUT}/approval-member-waiting.png` });

// head, waiting
const ph = await open(H);
v = await view(ph);
ok(v.approve && v.start, "Head: sees Approve and Start bracket", v);
ok(/committee member created this event/i.test(v.msg ?? ""), "Head: told why it needs approval", v.msg);
await ph.screenshot({ path: `${OUT}/approval-head-waiting.png` });
await ph.click("#approveT"); await ph.waitForNetworkIdle({ idleTime: 200 });
v = await view(ph);
ok(!v.approve && v.msg === null && /Approved by u021/.test(v.text), "Head: after approving, the button and message go and it says who approved", v);
ok(sql("SELECT approved_by a FROM tournament")[0].a === HEAD, "…and the approval is saved");

// member, approved
await pm.reload({ waitUntil: "networkidle0" });
v = await view(pm);
ok(v.start && v.msg === null && /Approved by u021/.test(v.text), "member: Start bracket is back once approved", v);
await pm.screenshot({ path: `${OUT}/approval-member-approved.png` });

// mobile width: the message wraps, no sideways scroll
reset();
await call(M, "POST", "/api/admin/tournament", { name: "Member Cup" });
await pm.setViewport({ width: 375, height: 800 }); await pm.reload({ waitUntil: "networkidle0" });
v = await view(pm);
const wide = await pm.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
ok(v.msg === MSG && !wide, "phone width: waiting message shown from the draft stage, no sideways scroll", { v: v.msg, wide });
await pm.screenshot({ path: `${OUT}/approval-member-mobile.png` });

ok(errs.length === 0, "no page errors", errs);
await br.close();
reset();
sql(`DELETE FROM admins WHERE discord_id IN ('${HEAD}', '${MEM}')`);
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
