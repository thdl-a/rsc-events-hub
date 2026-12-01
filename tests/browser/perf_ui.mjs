// Browser: switching Admin tabs reuses what was just loaded (no /api/me, settings, staff list or tournament again) and
// fetches only that tab's own data; overrides and links load only on the Players tab; Refresh reloads everything.
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, (e) => { console.log("FAIL crashed: " + String(e?.stack ?? e).split("\n").slice(0, 3).join(" | ")); process.exit(1); });
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
import puppeteer from "puppeteer-core";
const [ROOT, STATE, OUT] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url"); return `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reset = () => sql(["reports", "series", "team_members", "teams", "signups", "brackets", "team_leaves", "team_subs", "test_players", "lobbies", "tournament"].map((t) => `DELETE FROM ${t}`).join("; ") + "; DELETE FROM links WHERE discord_id LIKE '997%'");
reset();

const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const pg = await br.newPage(); await pg.setViewport({ width: 1300, height: 900 });
pg.on("pageerror", (e) => errs.push(e.message));
let seen = [];
pg.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/")) seen.push(u.pathname + u.search); });
await pg.evaluateOnNewDocument(() => { localStorage.setItem("rscev_admintab", "run"); });
await pg.setCookie({ name: "session", value: mint("998000000000000001"), domain: "localhost", path: "/" });
await pg.goto(B + "/admin", { waitUntil: "networkidle0" });
const first = [...seen];
ok(["/api/me", "/api/admin/settings", "/api/admin/admins", "/api/tournament"].every((p) => first.includes(p)), "first load: me, settings, staff list and tournament", first);
ok(!first.some((p) => p.startsWith("/api/admin/overrides") || p.startsWith("/api/admin/links")), "…but not overrides or links (Players tab only)", first);

const click = async (label) => {
  seen = [];
  const t0 = Date.now();
  await pg.evaluate((l) => [...document.querySelectorAll("#tabs button")].find((b) => b.textContent === l).click(), label);
  await pg.waitForNetworkIdle({ idleTime: 150 });
  return { reqs: [...seen], ms: Date.now() - t0, text: await pg.evaluate(() => document.querySelector("#app").innerText) };
};
let r = await click("Team");
ok(r.reqs.length === 0 && /Team/.test(r.text), "Team tab: shown from what was loaded, no requests", r.reqs);
r = await click("Players");
ok(r.reqs.length === 2 && r.reqs.some((p) => p.startsWith("/api/admin/overrides")) && r.reqs.some((p) => p.startsWith("/api/admin/links")) && /MMR overrides/.test(r.text), "Players tab: only overrides and links", r.reqs);
r = await click("History");
ok(r.reqs.length === 1 && r.reqs[0] === "/api/admin/history" && /Seasons/.test(r.text), "History tab: only its own data", r.reqs);
r = await click("Players");
ok(r.reqs.length === 0 && /MMR overrides/.test(r.text), "back to Players within a minute: nothing fetched", r.reqs);
r = await click("Run");
ok(r.reqs.length === 0, "Run tab with no event running: nothing fetched", r.reqs);
await pg.screenshot({ path: `${OUT}/perf-run.png` });

// Refresh reloads everything
seen = [];
await pg.click("#refreshBtn"); await pg.waitForNetworkIdle({ idleTime: 150 });
ok(["/api/me", "/api/admin/settings", "/api/admin/admins", "/api/tournament"].every((p) => seen.includes(p)), "Refresh reloads everything", seen);

// an action reloads everything too (create a draft event)
seen = [];
await pg.evaluate(() => [...document.querySelectorAll("#tabs button")].find((b) => b.textContent === "Run").click());
await pg.waitForNetworkIdle({ idleTime: 150 });
ok(!!(await pg.$("#tName")), "Run tab with no event shows the create form");
await pg.type("#tName", "Perf UI"); seen = [];
await pg.evaluate(() => document.querySelector("#createT").click()); await pg.waitForNetworkIdle({ idleTime: 200 });
ok(seen.includes("/api/admin/tournament") && seen.includes("/api/tournament") && seen.includes("/api/me"), "after an action the page reloads everything", seen);
sql("DELETE FROM tournament");

// a live event: the Run tab always refetches the bracket
sql(`INSERT OR REPLACE INTO tournament (id, name, status, config) VALUES (1, 'Perf UI', 'live', '{"test":true}')`);
seen = [];
await pg.click("#refreshBtn"); await pg.waitForNetworkIdle({ idleTime: 150 });
await click("Team");
r = await click("Run");
ok(r.reqs.length === 1 && r.reqs[0] === "/api/tournament", "during an event, the Run tab refetches the bracket (and only that)", r.reqs);

ok(errs.length === 0, "no page errors", errs);
await br.close();
reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
