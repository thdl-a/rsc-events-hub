import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
import puppeteer from "puppeteer-core";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8790", G = "111111111111111111";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id, extra = {}) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "tester", exp: Math.floor(Date.now() / 1000) + 1800, ...extra })).toString("base64url"); return `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
const HEAD = "998000000000000001", MEM = "998000000000000003";
sql(`UPDATE settings SET discord_guild_id = NULL, discord_guild_pending = NULL, discord_guild_pending_by = NULL; DELETE FROM admins WHERE discord_id != '${HEAD}'; UPDATE admins SET paused_at = NULL, last_seen = datetime('now'), protected = 0`);
const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const pg = await br.newPage(); await pg.setViewport({ width: 1300, height: 900 });
const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
pg.on("dialog", (d) => d.accept());
const hits = []; pg.on("request", (r) => { const u = new URL(r.url()); if (/^\/(api|auth)\//.test(u.pathname)) hits.push(u.pathname); });
const text = () => pg.evaluate(() => document.body.innerText);
const wait = (fn, arg) => pg.waitForFunction(fn, { timeout: 15000 }, arg).catch(() => {});
const adminTab = async (name) => { await pg.goto(B + "/admin", { waitUntil: "load" }); await wait(() => document.querySelector("#tabs button")); await pg.evaluate((n) => [...document.querySelectorAll("#tabs button")].find((b) => b.textContent.trim() === n)?.click(), name); };
const cookie = async (v) => { await pg.deleteCookie({ name: "session", domain: "localhost" }); if (v) await pg.setCookie({ name: "session", value: v, domain: "localhost", path: "/" }); };

// ---------- demo ----------
const window_name = JSON.parse(fs.readFileSync("public/demo-data.js", "utf8").replace(/^[^=]*= /s, "").replace(/;\s*$/, ""))["/api/me"].playerName;
await cookie(null);
await pg.goto(B + "/demo", { waitUntil: "load" });
await wait(() => document.body.innerText.includes("Demo Weekly"));
let tx = await text();
ok(pg.url().endsWith("/demo/"), "/demo opens the demo", pg.url());
ok(tx.includes("DEMO") && tx.toLowerCase().includes("nothing is saved"), "DEMO banner", tx.slice(0, 300));
ok(tx.includes("Demo Weekly") && tx.includes(window_name), "sample event and sample player (their team)", tx.slice(0, 600));
ok(!tx.includes("Sign in with Discord") && tx.includes("Exit demo"), "no sign-in needed; exit link shown");
const btn = await pg.$("[data-act]");
if (btn) { await btn.click(); await wait(() => document.body.innerText.includes("Demo only, nothing is saved")); }
ok(!!btn && (await text()).includes("Demo only, nothing is saved"), "a write button says Demo only, nothing is saved", btn ? "" : "no action button");
const statsHref = await pg.$eval("#meta a[href*='stats']", (a) => a.getAttribute("href"));
ok(statsHref === "/demo/stats", "header Stats link stays in the demo", statsHref);
await pg.goto(B + "/demo/stats", { waitUntil: "load" });
await wait(() => document.querySelectorAll("#lb tbody tr").length > 5);
ok((await pg.$$("#lb tbody tr")).length >= 20, "demo leaderboard has rows");
const plink = await pg.$eval("#lb tbody a[href*='player=']", (a) => a.getAttribute("href"));
ok(plink.startsWith("/demo/stats?player="), "player links stay in the demo", plink);
await pg.goto(B + plink, { waitUntil: "load" }); await wait(() => document.body.innerText.includes("Demo Cup"));
ok((await text()).includes("Demo Cup"), "demo player page shows their events");
for (const t of ["tiers", "events", "hof"]) {
  await pg.goto(B + "/demo/stats?tab=" + t, { waitUntil: "load" }); await wait(() => !document.querySelector(".loading"));
  tx = await text(); ok(!/isn't part of the demo|Request failed/.test(tx) && tx.length > 200, `demo stats tab ${t} renders`, tx.slice(0, 300));
}
await pg.goto(B + "/demo/stats?event=1", { waitUntil: "load" }); await wait(() => document.body.innerText.includes("Demo Cup #1"));
ok((await text()).includes("Demo Cup #1"), "demo event page");
ok(hits.length === 0, "demo never calls /api or /auth", hits.slice(0, 5));
ok(errs.length === 0, "demo: no page errors", errs);

// ---------- gate: check on ----------
sql(`UPDATE settings SET discord_guild_id = '${G}', discord_guild_home = '${G}'; INSERT INTO admins (discord_id, label, role, paused_at) VALUES ('${MEM}', 'mem', 'member', datetime('now'))`);
await cookie(null);
await pg.goto(B + "/", { waitUntil: "load" }); await wait(() => document.querySelector(".gate"));
tx = await text();
ok(tx.includes("Welcome to RSC Events") && tx.includes("Sign in with Discord") && tx.includes("Try the demo") && tx.includes("discord.gg/rsc"), "signed out: sign-in screen with demo + join link", tx.slice(0, 400));
ok(!tx.includes("Demo Weekly"), "signed out: no tournament shown");
await pg.click(".gate a[href='/demo']"); await wait(() => document.body.innerText.includes("Demo Weekly"));
ok(pg.url().endsWith("/demo/") && (await text()).includes("Demo Weekly"), "Try the demo works while the check is on");
await cookie(mint("993000000000000901", { g: G, m: false }));
for (const p of ["/", "/stats", "/admin"]) {
  await pg.goto(B + p, { waitUntil: "load" }); await wait(() => document.querySelector(".gate"));
  tx = await text();
  ok(tx.includes("Join the RSC Discord") && tx.includes("discord.gg/rsc") && tx.includes("Try the demo") && !tx.includes("Demo Weekly"), `guest on ${p}: join page only`, tx.slice(0, 300));
}
ok((await pg.$eval(".gate a.btn.primary", (a) => a.href)) === "https://discord.gg/rsc", "join button goes to discord.gg/rsc");
await cookie(mint("993000000000000901"));
await pg.goto(B + "/", { waitUntil: "load" }); await wait(() => document.querySelector(".gate"));
ok((await text()).includes("Please sign in again"), "old session: asked to sign in again");
await cookie(mint("993000000000000901", { g: G, m: true }));
await pg.goto(B + "/", { waitUntil: "load" }); await wait(() => document.body.innerText.includes("Demo Weekly"));
ok((await text()).includes("Demo Weekly") && !(await pg.$(".gate")), "member: normal site");
await pg.goto(B + "/?error=discord_check", { waitUntil: "load" }); await wait(() => document.body.innerText.includes("Couldn't check"));
ok((await text()).includes("Couldn't check your RSC Discord membership"), "Discord error message");
await cookie(null);
await pg.goto(B + "/?error=discord_check", { waitUntil: "load" }); await wait(() => document.querySelector(".gate"));
ok((await text()).includes("Couldn't check your RSC Discord membership"), "Discord error shown above the sign-in screen");

// paused staff
await cookie(mint(MEM, { g: G, m: true }));
await pg.goto(B + "/", { waitUntil: "load" }); await wait(() => document.body.innerText.includes("paused"));
ok((await text()).includes("Ask an Events Committee Head or an RSC Admin to restore it"), "paused staff: message on home");
await pg.goto(B + "/admin", { waitUntil: "load" }); await wait(() => document.body.innerText.includes("paused"));
ok((await text()).includes("Your staff access was paused"), "paused staff: admin page explains");

// head: Team + Admin tabs
await cookie(mint(HEAD, { g: G, m: true }));
await adminTab("Team"); await wait(() => document.querySelector("[data-restore]"));
tx = await text();
ok(tx.includes("In server") && /Paused: not in server since/.test(tx) && tx.includes("1 staff member is paused"), "Team tab: In server column + paused row", tx.slice(0, 800));
ok(!!(await pg.$(`[data-restore='${MEM}']`)) && !!(await pg.$(`[data-del='${MEM}']`)), "Restore and Remove buttons");
ok(/Yes · /.test(tx), "In server: last confirmed date");
await pg.click(`[data-restore='${MEM}']`); await wait(() => !document.querySelector("[data-restore]"));
ok(!(await pg.$("[data-restore]")) && sql(`SELECT paused_at p FROM admins WHERE discord_id='${MEM}'`)[0].p === null, "Restore clears the pause");
await adminTab("Admin"); await wait(() => document.getElementById("offGuild"));
tx = await text();
ok(tx.includes("Discord server check") && tx.includes("On. Only members") && !(await pg.$("#guildId")), "Admin tab: check is on, no server ID field", tx.slice(0, 500));
await pg.click("#offGuild"); await wait(() => document.body.innerText.includes("Off. Anyone"));
ok((await text()).includes("Off. Anyone with a Discord account") && sql("SELECT discord_guild_home h FROM settings")[0].h === G, "Turn off keeps the stored ID");
await pg.click("#onGuild"); await wait(() => document.body.innerText.includes("Turning on"));
tx = await text();
ok(tx.includes("Turning on") && tx.includes("Sign out and sign in again") && sql("SELECT discord_guild_pending p FROM settings")[0].p === G, "Turn on: pending until you sign in again", tx.slice(0, 600));
sql("UPDATE settings SET discord_guild_home = NULL, discord_guild_pending = NULL");
await adminTab("Team"); await adminTab("Admin"); await wait(() => document.body.innerText.includes("Discord server check"));
ok((await text()).includes("isn't set up yet") && !(await pg.$("#onGuild")), "no stored ID: explains, no Turn on button");
await adminTab("Team"); await wait(() => document.querySelector("#addAdmin"));
ok(!(await text()).includes("In server"), "check off: no In server column");
ok(errs.length === 0, "no page errors", errs);
await br.close();
sql(`DELETE FROM admins WHERE discord_id != '${HEAD}'; UPDATE settings SET discord_guild_id = NULL, discord_guild_pending = NULL, discord_guild_pending_by = NULL, discord_guild_home = NULL`);
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
